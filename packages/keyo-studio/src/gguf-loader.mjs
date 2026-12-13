// KEYO-owned GGUF model loader: maps GGUF metadata and tensors to KeyoEngine
// without expanding quantized 2D/3D weight matrices to float32.
import path from 'node:path';
import { GgufFile } from './gguf.mjs';
import { typeInfo, dequantize } from './gguf-quant.mjs';
import { GgufTokenizer } from './gguf-tokenizer.mjs';
import { cpuKernel } from './cpu-kernel.mjs';
import { KeyoEngine } from './engine.mjs';

const BLOCK_SCRATCH_ROWS_BYTES = 2 * 1024 * 1024; // 2 MiB bounded scratch per matvec
const NATIVE_QUANT_TYPES = new Set([0, 1, 2, 6, 8, 10, 11, 12, 13, 14, 20, 23, 30]); // F32, F16, Q4_0, Q5_0, Q8_0, Q2_K, Q3_K, Q4_K, Q5_K, Q6_K, IQ4_NL, IQ4_XS, BF16
const SUPPORTED_ARCHS = new Set(['qwen2', 'llama', 'qwen3', 'qwen3moe', 'qwen2moe', 'mistral', 'phi3', 'gemma', 'gemma2']);

export function buildGgufConfig(gguf, { maxContext } = {}) {
  const arch = gguf.architecture;
  if (!SUPPORTED_ARCHS.has(arch)) {
    throw new Error(`Unsupported GGUF architecture "${arch}". Supported: ${[...SUPPORTED_ARCHS].join(', ')}.`);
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
  const headDim = meta.get(`${arch}.attention.key_length`) ?? (hidden / heads);
  const expertCount = meta.get(`${arch}.expert_count`) ?? 0;
  const expertUsedCount = meta.get(`${arch}.expert_used_count`) ?? 0;
  const expertFeedForward = meta.get(`${arch}.expert_feed_forward_length`) ?? null;
  const sharedExpertIntermediate = meta.get(`${arch}.expert_shared_feed_forward_length`) ?? null;
  const intermediate = meta.get(`${arch}.feed_forward_length`) ?? expertFeedForward ?? hidden * 4;
  const eps = meta.get(`${arch}.attention.layer_norm_rms_epsilon`) ?? 1e-5;
  const theta = meta.get(`${arch}.rope.freq_base`) ?? 10000;
  const ctxLength = meta.get(`${arch}.context_length`) ?? 2048;
  const slidingWindow = meta.get(`${arch}.attention.sliding_window`) ?? null;
  const attnLogitSoftcap = meta.get(`${arch}.attn_logit_softcapping`) ?? null;
  const finalLogitSoftcap = meta.get(`${arch}.final_logit_softcapping`) ?? null;

  // YaRN / scaled RoPE metadata
  const ropeScaleType = meta.get(`${arch}.rope.scaling.type`);
  const ropeScaleFactor = meta.get(`${arch}.rope.scaling.factor`);
  let ropeYarn = null;
  if (ropeScaleType === 'yarn' && Number.isFinite(ropeScaleFactor) && ropeScaleFactor > 1) {
    ropeYarn = {
      type: 'yarn',
      factor: ropeScaleFactor,
      original_context_length: meta.get(`${arch}.rope.scaling.original_context_length`) ?? 4096,
      attn_factor: meta.get(`${arch}.rope.scaling.attn_factor`) ?? undefined,
    };
  }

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
  const isGemma = arch === 'gemma' || arch === 'gemma2';

  return {
    model_type: arch,
    hidden_size: hidden,
    num_hidden_layers: layers,
    num_attention_heads: heads,
    num_key_value_heads: kvHeads,
    head_dim: headDim,
    intermediate_size: intermediate,
    num_experts: expertCount,
    num_experts_per_tok: expertUsedCount,
    moe_intermediate_size: expertFeedForward ?? intermediate,
    shared_expert_intermediate_size: sharedExpertIntermediate,
    norm_topk_prob: arch === 'qwen3moe',
    vocab_size: tokens.length,
    max_position_embeddings: ctxLength,
    rms_norm_eps: eps,
    rope_theta: theta,
    rope_yarn: ropeYarn,
    sliding_window: slidingWindow,
    attn_logit_softcap: attnLogitSoftcap,
    final_logit_softcap: finalLogitSoftcap,
    embed_scale: isGemma ? Math.sqrt(hidden) : 1,
    rms_norm_offset: isGemma ? 1 : 0,
    // Llama and Mistral GGUF files store Q/K weights permuted for interleaved RoPE pairs (2i, 2i+1).
    rope_layout: (arch === 'llama' || arch === 'mistral') ? 'interleaved' : 'half',
    hidden_act: isGemma ? 'geglu' : 'silu',
    tie_word_embeddings: !hasOutput,
    bos_token_id: Number.isInteger(bosId) ? bosId : undefined,
    eos_token_id: eosIds.length <= 1 ? (eosIds[0] ?? 0) : eosIds,
    chat_template: typeof chatTemplate === 'string' ? chatTemplate : undefined,
    bos_token: Number.isInteger(bosId) ? tokens[bosId] : '',
    eos_token: eosIds.length ? tokens[eosIds[0]] : '',
    max_context_override: maxContext ?? Math.min(ctxLength, 4096),
    gguf_format: true,
  };
}

function makeQuantized2DView(gguf, entry, rows, cols, sliceByteOffset, mmapHandle, kernel) {
  const info = typeInfo(entry.typeId);
  if (!info || !entry.dequantizable) {
    throw new Error(`Tensor "${entry.name}" uses unsupported GGUF type ${entry.type}.`);
  }
  const rowBytes = (cols / info.blockSize) * info.typeSize;
  const totalBytes = rows * rowBytes;
  const absOffset = entry.offset + sliceByteOffset;
  const canUseNativeMmap = Boolean(
    mmapHandle !== null &&
    kernel &&
    typeof kernel.matvecMmap === 'function' &&
    NATIVE_QUANT_TYPES.has(entry.typeId)
  );
  const rowsPerChunk = Math.max(1, Math.min(rows, Math.floor(BLOCK_SCRATCH_ROWS_BYTES / (cols * 4))));

  return {
    shape: [rows, cols],
    ggufType: entry.type,
    ggufTypeId: entry.typeId,
    ggufOffset: absOffset,
    ggufBytes: totalBytes,
    row(r) {
      if (!Number.isInteger(r) || r < 0 || r >= rows) throw new Error('Invalid GGUF tensor row.');
      const raw = gguf.readRaw(entry.name, sliceByteOffset + r * rowBytes, rowBytes);
      return dequantize(entry.type, raw, cols);
    },
    readAllFloat32() {
      const raw = gguf.readRaw(entry.name, sliceByteOffset, totalBytes);
      return dequantize(entry.type, raw, rows * cols);
    },
    multiply(vector, guard = () => {}, out = null) {
      if (vector.length !== cols) throw new Error('Matrix/vector shape mismatch.');
      const output = out ?? new Float32Array(rows);
      if (canUseNativeMmap && vector instanceof Float32Array) {
        guard();
        kernel.matvecMmap(mmapHandle, absOffset, rows, cols, entry.typeId, vector, output);
        return output;
      }
      for (let first = 0; first < rows; first += rowsPerChunk) {
        guard();
        const count = Math.min(rowsPerChunk, rows - first);
        const raw = gguf.readRaw(entry.name, sliceByteOffset + first * rowBytes, count * rowBytes);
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
        kernel.matmulMmap(mmapHandle, absOffset, rows, cols, entry.typeId, inputs, batchSize, output);
        return output;
      }
      for (let first = 0; first < rows; first += rowsPerChunk) {
        guard();
        const count = Math.min(rowsPerChunk, rows - first);
        const raw = gguf.readRaw(entry.name, sliceByteOffset + first * rowBytes, count * rowBytes);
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

function makeQuantizedTensor(gguf, entry, mmapHandle, kernel) {
  if (entry.dims.length === 1) {
    return { shape: [entry.dims[0]], data: gguf.readFloat32(entry.name), ggufType: entry.type };
  }
  if (entry.dims.length === 2) {
    return makeQuantized2DView(gguf, entry, entry.dims[1], entry.dims[0], 0, mmapHandle, kernel);
  }
  throw new Error(`Unsupported tensor rank ${entry.dims.length} for "${entry.name}".`);
}

function sliceStackedExperts(gguf, entry, mmapHandle, kernel) {
  if (entry.dims.length !== 3) throw new Error(`Expected 3D stacked expert tensor for "${entry.name}".`);
  const [cols, rows, numExperts] = entry.dims;
  const info = typeInfo(entry.typeId);
  if (!info) throw new Error(`Unsupported expert tensor type ${entry.type}.`);
  const expertBytes = rows * (cols / info.blockSize) * info.typeSize;
  return Array.from({ length: numExperts }, (_, e) =>
    makeQuantized2DView(gguf, entry, rows, cols, e * expertBytes, mmapHandle, kernel)
  );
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
    const arch = gguf.architecture;
    const layers = gguf.metadata.get(`${arch}.block_count`);
    const numExperts = gguf.metadata.get(`${arch}.expert_count`) ?? 0;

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
      mapTensor(g + 'post_attention_norm.weight', p + 'post_attention_norm.weight', false);
      mapTensor(g + 'post_ffw_norm.weight', p + 'post_ffw_norm.weight', false);

      // Qwen3 per-head QK-norm weights
      mapTensor(g + 'attn_q_norm.weight', p + 'self_attn.q_norm.weight', false);
      mapTensor(g + 'attn_k_norm.weight', p + 'self_attn.k_norm.weight', false);

      mapTensor(g + 'attn_q.weight', p + 'self_attn.q_proj.weight', true);
      mapTensor(g + 'attn_q.bias', p + 'self_attn.q_proj.bias', false);
      mapTensor(g + 'attn_k.weight', p + 'self_attn.k_proj.weight', true);
      mapTensor(g + 'attn_k.bias', p + 'self_attn.k_proj.bias', false);
      mapTensor(g + 'attn_v.weight', p + 'self_attn.v_proj.weight', true);
      mapTensor(g + 'attn_v.bias', p + 'self_attn.v_proj.bias', false);
      mapTensor(g + 'attn_output.weight', p + 'self_attn.o_proj.weight', true);
      mapTensor(g + 'attn_output.bias', p + 'self_attn.o_proj.bias', false);

      if (numExperts > 0 && gguf.tensorByName.has(g + 'ffn_gate_inp.weight')) {
        // Mixture-of-Experts layer
        mapTensor(g + 'ffn_gate_inp.weight', p + 'mlp.gate.weight', true);
        if (gguf.tensorByName.has(g + 'ffn_gate_exps.weight')) {
          const gates = sliceStackedExperts(gguf, gguf.tensorByName.get(g + 'ffn_gate_exps.weight'), mmapHandle, kernel);
          const ups = sliceStackedExperts(gguf, gguf.tensorByName.get(g + 'ffn_up_exps.weight'), mmapHandle, kernel);
          const downs = sliceStackedExperts(gguf, gguf.tensorByName.get(g + 'ffn_down_exps.weight'), mmapHandle, kernel);
          for (let e = 0; e < gates.length; e++) {
            tensors.set(`${p}mlp.experts.${e}.gate_proj.weight`, gates[e]);
            tensors.set(`${p}mlp.experts.${e}.up_proj.weight`, ups[e]);
            tensors.set(`${p}mlp.experts.${e}.down_proj.weight`, downs[e]);
          }
        } else {
          for (let e = 0; e < numExperts; e++) {
            mapTensor(`${g}ffn_gate.${e}.weight`, `${p}mlp.experts.${e}.gate_proj.weight`, true);
            mapTensor(`${g}ffn_up.${e}.weight`, `${p}mlp.experts.${e}.up_proj.weight`, true);
            mapTensor(`${g}ffn_down.${e}.weight`, `${p}mlp.experts.${e}.down_proj.weight`, true);
          }
        }
        // Optional shared expert
        mapTensor(g + 'ffn_gate_shexp.weight', p + 'mlp.shared_expert.gate_proj.weight', false);
        mapTensor(g + 'ffn_up_shexp.weight', p + 'mlp.shared_expert.up_proj.weight', false);
        mapTensor(g + 'ffn_down_shexp.weight', p + 'mlp.shared_expert.down_proj.weight', false);
        mapTensor(g + 'ffn_gate_inp_shexp.weight', p + 'mlp.shared_expert_gate.weight', false);
      } else {
        // Dense MLP layer
        mapTensor(g + 'ffn_gate.weight', p + 'mlp.gate_proj.weight', true);
        mapTensor(g + 'ffn_up.weight', p + 'mlp.up_proj.weight', true);
        mapTensor(g + 'ffn_down.weight', p + 'mlp.down_proj.weight', true);
      }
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

export function loadGgufEngine(filename, { kernel = process.env.KEYO_CPU_KERNEL ?? 'javascript', maxContext, kvCacheQuant, gpuLayers = 0, gpuBackend = null } = {}) {
  const nativeAddon = cpuKernel(kernel);
  const gguf = GgufFile.open(filename);
  try {
    const config = buildGgufConfig(gguf, { maxContext });
    const tokenizer = new GgufTokenizer(gguf.metadata, gguf.architecture);
    const tensors = loadGgufTensors(gguf, filename, { kernel: nativeAddon });
    try {
      return new KeyoEngine(config, tensors, tokenizer, path.basename(filename), { kvCacheQuant, gpuLayers, gpuBackend });
    } catch (error) {
      tensors.close?.();
      throw error;
    }
  } catch (error) {
    gguf.close();
    throw error;
  }
}
