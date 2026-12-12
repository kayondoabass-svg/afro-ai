// KEYO-owned GGUF model loader: maps GGUF metadata and tensors to KeyoEngine
// without expanding quantized 2D weight matrices to float32.
import path from 'node:path';
import { GgufFile } from './gguf.mjs';
import { typeInfo, dequantize } from './gguf-quant.mjs';
import { GgufTokenizer } from './gguf-tokenizer.mjs';
import { cpuKernel } from './cpu-kernel.mjs';
import { KeyoEngine } from './engine.mjs';

const BLOCK_SCRATCH_ROWS_BYTES = 2 * 1024 * 1024; // 2 MiB bounded scratch per matvec
const NATIVE_QUANT_TYPES = new Set([0, 1, 2, 6, 8, 12, 13, 14, 30]); // F32, F16, Q4_0, Q5_0, Q8_0, Q4_K, Q5_K, Q6_K, BF16

export function buildGgufConfig(gguf, { maxContext } = {}) {
  const arch = gguf.architecture;
  if (!['qwen2', 'llama'].includes(arch)) {
    throw new Error(`Unsupported GGUF architecture "${arch}". Supported: qwen2, llama.`);
  }
  const meta = gguf.metadata;
  const req = key => {
    const val = meta.get(key);
    if (val === undefined || val === null) throw new Error(`GGUF is missing required metadata "${key}".`);
    return val;
  };
  const hidden = req(`${arch}.embedding_length`);
  const layers = req(`${arch}.block_count`);
  const heads = req(`${arch}.attention.head_count`);
  const kvHeads = meta.get(`${arch}.attention.head_count_kv`) ?? heads;
  const intermediate = req(`${arch}.feed_forward_length`);
  const eps = meta.get(`${arch}.attention.layer_norm_rms_epsilon`) ?? 1e-5;
  const theta = meta.get(`${arch}.rope.freq_base`) ?? 10000;
  const ctxLength = meta.get(`${arch}.context_length`) ?? 2048;
  const tokens = meta.get('tokenizer.ggml.tokens');
  if (!Array.isArray(tokens) || !tokens.length) throw new Error('GGUF is missing tokenizer.ggml.tokens.');

  const eosSet = new Set();
  for (const key of ['tokenizer.ggml.eos_token_id', 'tokenizer.ggml.eot_token_id']) {
    const id = meta.get(key);
    if (Number.isInteger(id) && id >= 0 && id < tokens.length) eosSet.add(id);
  }
  const bosId = meta.get('tokenizer.ggml.bos_token_id');
  const eosIds = [...eosSet];
  const hasOutput = gguf.tensorByName.has('output.weight');
  const chatTemplate = meta.get('tokenizer.chat_template') ?? null;

  return {
    model_type: arch,
    hidden_size: hidden,
    num_hidden_layers: layers,
    num_attention_heads: heads,
    num_key_value_heads: kvHeads,
    intermediate_size: intermediate,
    vocab_size: tokens.length,
    max_position_embeddings: ctxLength,
    rms_norm_eps: eps,
    rope_theta: theta,
    // GGUF converts Llama Q/K weights to interleaved RoPE pairs (2i, 2i+1),
    // while Qwen2 GGUF keeps NeoX half-split RoPE pairs (i, i + headSize/2).
    rope_layout: arch === 'llama' ? 'interleaved' : 'half',
    hidden_act: 'silu',
    tie_word_embeddings: !hasOutput,
    bos_token_id: Number.isInteger(bosId) ? bosId : undefined,
    eos_token_id: eosIds.length <= 1 ? (eosIds[0] ?? 0) : eosIds,
    chat_template: typeof chatTemplate === 'string' ? chatTemplate : undefined,
    bos_token: Number.isInteger(bosId) ? tokens[bosId] : '',
    eos_token: eosIds.length ? tokens[eosIds[0]] : '',
    max_context_override: maxContext ?? Math.min(ctxLength, 2048),
    gguf_format: true,
  };
}

function makeQuantizedTensor(gguf, entry, mmapHandle, kernel) {
  // GGUF dims are [ne0, ne1] where ne0 is inner contiguous cols and ne1 is outer rows.
  if (entry.dims.length === 1) {
    return { shape: [entry.dims[0]], data: gguf.readFloat32(entry.name), ggufType: entry.type };
  }
  if (entry.dims.length !== 2) {
    throw new Error(`Unsupported tensor rank ${entry.dims.length} for "${entry.name}".`);
  }
  const cols = entry.dims[0];
  const rows = entry.dims[1];
  const info = typeInfo(entry.typeId);
  if (!info || !entry.dequantizable) {
    throw new Error(`Tensor "${entry.name}" uses unsupported GGUF type ${entry.type}.`);
  }
  const rowBytes = (cols / info.blockSize) * info.typeSize;
  const canUseNativeMmap = Boolean(
    mmapHandle !== null &&
    kernel &&
    typeof kernel.matvecMmap === 'function' &&
    NATIVE_QUANT_TYPES.has(entry.typeId)
  );

  // Bounded scratch for JS fallback (never allocates full matrix)
  const rowsPerChunk = Math.max(1, Math.min(rows, Math.floor(BLOCK_SCRATCH_ROWS_BYTES / (cols * 4))));

  return {
    shape: [rows, cols],
    ggufType: entry.type,
    ggufTypeId: entry.typeId,
    row(r) {
      if (!Number.isInteger(r) || r < 0 || r >= rows) throw new Error('Invalid GGUF tensor row.');
      const raw = gguf.readRaw(entry.name, r * rowBytes, rowBytes);
      return dequantize(entry.type, raw, cols);
    },
    multiply(vector, guard = () => {}, out = null) {
      if (vector.length !== cols) throw new Error('Matrix/vector shape mismatch.');
      const output = out ?? new Float32Array(rows);
      if (canUseNativeMmap && vector instanceof Float32Array) {
        guard();
        kernel.matvecMmap(mmapHandle, entry.offset, rows, cols, entry.typeId, vector, output);
        return output;
      }
      for (let first = 0; first < rows; first += rowsPerChunk) {
        guard();
        const count = Math.min(rowsPerChunk, rows - first);
        const raw = gguf.readRaw(entry.name, first * rowBytes, count * rowBytes);
        const decoded = dequantize(entry.type, raw, count * cols);
        for (let r = 0; r < count; r++) {
          let sum = 0;
          const base = r * cols;
          for (let c = 0; c < cols; c++) sum += decoded[base + c] * vector[c];
          output[first + r] = sum;
        }
      }
      return output;
    },
    multiplyBatch(inputs, batchSize, guard = () => {}, out = null) {
      if (inputs.length !== batchSize * cols) throw new Error('Batched matrix/vector shape mismatch.');
      const output = out ?? new Float32Array(batchSize * rows);
      if (canUseNativeMmap && typeof kernel.matmulMmap === 'function' && inputs instanceof Float32Array) {
        guard();
        kernel.matmulMmap(mmapHandle, entry.offset, rows, cols, entry.typeId, inputs, batchSize, output);
        return output;
      }
      for (let first = 0; first < rows; first += rowsPerChunk) {
        guard();
        const count = Math.min(rowsPerChunk, rows - first);
        const raw = gguf.readRaw(entry.name, first * rowBytes, count * rowBytes);
        const decoded = dequantize(entry.type, raw, count * cols);
        for (let b = 0; b < batchSize; b++) {
          const inBase = b * cols;
          const outBase = b * rows + first;
          for (let r = 0; r < count; r++) {
            let sum = 0;
            const wBase = r * cols;
            for (let c = 0; c < cols; c++) sum += decoded[wBase + c] * inputs[inBase + c];
            output[outBase + r] = sum;
          }
        }
      }
      return output;
    },
  };
}

export function loadGgufTensors(gguf, filename, { kernel = null } = {}) {
  let mmapHandle = null;
  if (kernel && typeof kernel.openMmap === 'function') {
    mmapHandle = kernel.openMmap(filename);
  }
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (mmapHandle !== null && kernel && typeof kernel.closeMmap === 'function') {
      try { kernel.closeMmap(mmapHandle); } catch {}
      mmapHandle = null;
    }
    gguf.close();
  };

  try {
    const tensors = new Map();
    const layers = gguf.metadata.get(`${gguf.architecture}.block_count`);

    const mapTensor = (ggufName, engineName, required = true) => {
      const entry = gguf.tensorByName.get(ggufName);
      if (!entry) {
        if (required) throw new Error(`GGUF is missing required tensor "${ggufName}".`);
        return;
      }
      tensors.set(engineName, makeQuantizedTensor(gguf, entry, mmapHandle, kernel));
    };

    mapTensor('token_embd.weight', 'model.embed_tokens.weight', true);
    mapTensor('output_norm.weight', 'model.norm.weight', true);
    mapTensor('output.weight', 'lm_head.weight', false);

    for (let i = 0; i < layers; i++) {
      const g = `blk.${i}.`;
      const p = `model.layers.${i}.`;
      mapTensor(g + 'attn_norm.weight', p + 'input_layernorm.weight', true);
      mapTensor(g + 'ffn_norm.weight', p + 'post_attention_layernorm.weight', true);
      mapTensor(g + 'attn_q.weight', p + 'self_attn.q_proj.weight', true);
      mapTensor(g + 'attn_q.bias', p + 'self_attn.q_proj.bias', false);
      mapTensor(g + 'attn_k.weight', p + 'self_attn.k_proj.weight', true);
      mapTensor(g + 'attn_k.bias', p + 'self_attn.k_proj.bias', false);
      mapTensor(g + 'attn_v.weight', p + 'self_attn.v_proj.weight', true);
      mapTensor(g + 'attn_v.bias', p + 'self_attn.v_proj.bias', false);
      mapTensor(g + 'attn_output.weight', p + 'self_attn.o_proj.weight', true);
      mapTensor(g + 'attn_output.bias', p + 'self_attn.o_proj.bias', false);
      mapTensor(g + 'ffn_gate.weight', p + 'mlp.gate_proj.weight', true);
      mapTensor(g + 'ffn_up.weight', p + 'mlp.up_proj.weight', true);
      mapTensor(g + 'ffn_down.weight', p + 'mlp.down_proj.weight', true);
    }

    Object.assign(tensors, {
      close,
      storage: mmapHandle !== null ? 'mmap' : 'disk',
      checkpointBytes: gguf.fileSize,
      kernel: mmapHandle !== null ? 'native' : 'javascript',
      shardCount: 1,
      format: 'gguf',
    });
    return tensors;
  } catch (error) {
    close();
    throw error;
  }
}

export function loadGgufEngine(filename, { kernel = process.env.KEYO_CPU_KERNEL ?? 'javascript', maxContext, kvCacheQuant } = {}) {
  const nativeAddon = cpuKernel(kernel);
  const gguf = GgufFile.open(filename);
  try {
    const config = buildGgufConfig(gguf, { maxContext });
    const tokenizer = new GgufTokenizer(gguf.metadata, gguf.architecture);
    const tensors = loadGgufTensors(gguf, filename, { kernel: nativeAddon });
    try {
      return new KeyoEngine(config, tensors, tokenizer, path.basename(filename), { kvCacheQuant });
    } catch (error) {
      tensors.close?.();
      throw error;
    }
  } catch (error) {
    gguf.close();
    throw error;
  }
}
