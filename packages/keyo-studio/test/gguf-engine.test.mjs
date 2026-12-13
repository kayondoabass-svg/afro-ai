import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { renderChatTemplate } from '../src/chat-template.mjs';
import { GgufTokenizer } from '../src/gguf-tokenizer.mjs';
import { GgufFile } from '../src/gguf.mjs';
import { dequantize, typeInfo } from '../src/gguf-quant.mjs';
import { rotary } from '../src/math.mjs';
import { cpuKernel } from '../src/cpu-kernel.mjs';
import { KeyoEngine } from '../src/engine.mjs';
import { ggufBytes, f32Bytes } from './gguf-fixture.mjs';

const NATIVE_BUILT = existsSync(new URL('../native/generated/keyo-kernels.node', import.meta.url));
const REF_GGUF = path.join(import.meta.dirname, 'fixtures/gguf-ref/ref.gguf');

// ---------- Phase 1: Safe Jinja Chat Template ----------
test('Phase 1: safe Jinja chat template renders Qwen2 ChatML and Llama 3 templates', () => {
  const qwenTpl = `{%- for message in messages %}{{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}{%- endfor %}{%- if add_generation_prompt %}{{- '<|im_start|>assistant\\n' }}{%- endif %}`;
  const rendered = renderChatTemplate(qwenTpl, {
    messages: [
      { role: 'system', content: 'You are concise.' },
      { role: 'user', content: 'Hello!' },
    ],
    add_generation_prompt: true,
  });
  assert.equal(rendered, '<|im_start|>system\nYou are concise.<|im_end|>\n<|im_start|>user\nHello!<|im_end|>\n<|im_start|>assistant\n');

  const llama3Tpl = `{{ bos_token }}{% for m in messages %}<|start_header_id|>{{ m['role'] }}<|end_header_id|>\n\n{{ m['content'].strip() }}<|eot_id|>{% endfor %}{% if add_generation_prompt %}<|start_header_id|>assistant<|end_header_id|>\n\n{% endif %}`;
  const renderedLlama = renderChatTemplate(llama3Tpl, {
    bos_token: '<|begin_of_text|>',
    messages: [{ role: 'user', content: '  Hi  ' }],
    add_generation_prompt: true,
  });
  assert.equal(renderedLlama, '<|begin_of_text|><|start_header_id|>user<|end_header_id|>\n\nHi<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n');
});

test('Phase 1: safe Jinja chat template rejects prototype traversal and unbounded templates', () => {
  assert.throws(() => renderChatTemplate('{{ messages.__proto__ }}', { messages: [] }), /Invalid property/);
  assert.throws(() => renderChatTemplate('{{ messages.constructor }}', { messages: [] }), /Invalid property/);
  assert.throws(() => renderChatTemplate('a'.repeat(40000), { messages: [] }), /size limit/);
});

// ---------- Phase 1: GGUF Tokenizer (gpt2 + SentencePiece llama) ----------
test('Phase 1: GGUF gpt2 byte-level BPE tokenizer encodes, merges and decodes UTF-8', () => {
  const meta = new Map([
    ['tokenizer.ggml.model', 'gpt2'],
    ['tokenizer.ggml.pre', 'qwen2'],
    ['tokenizer.ggml.tokens', ['<|endoftext|>', '<|im_start|>', '<|im_end|>', 'h', 'i', 'hi', 'Ġ', 'w', 'o', 'r', 'l', 'd', 'Ġworld']],
    ['tokenizer.ggml.token_type', [3, 3, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]],
    ['tokenizer.ggml.merges', ['h i', 'w o', 'wo r', 'wor l', 'worl d', 'Ġ world']],
    ['tokenizer.ggml.eos_token_id', 0],
    ['tokenizer.ggml.add_bos_token', false],
  ]);
  const tok = new GgufTokenizer(meta, 'qwen2');
  const ids = tok.encode('hi');
  assert.deepEqual(ids, [5]);
  assert.equal(tok.decode(ids), 'hi');
  const chatIds = tok.encode('<|im_start|>hi<|im_end|>', true);
  assert.deepEqual(chatIds, [1, 5, 2]);
});

test('Phase 1: GGUF SentencePiece llama tokenizer supports scores and <0xNN> byte fallback', () => {
  const tokens = ['<unk>', '<s>', '</s>', '▁', 'h', 'e', 'l', 'o', '▁h', '▁he', '▁hel', '▁hell', '▁hello'];
  const types = [2, 3, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  const scores = [0, 0, 0, -1, -2, -2, -2, -2, -0.5, -0.4, -0.3, -0.2, -0.1];
  // Add byte fallback tokens for '!' (0x21)
  tokens.push('<0x21>');
  types.push(6);
  scores.push(-10);
  const meta = new Map([
    ['tokenizer.ggml.model', 'llama'],
    ['tokenizer.ggml.tokens', tokens],
    ['tokenizer.ggml.token_type', types],
    ['tokenizer.ggml.scores', scores],
    ['tokenizer.ggml.bos_token_id', 1],
    ['tokenizer.ggml.eos_token_id', 2],
    ['tokenizer.ggml.add_bos_token', true],
  ]);
  const tok = new GgufTokenizer(meta, 'llama');
  const ids = tok.encode('hello!');
  assert.deepEqual(ids, [1, 12, 13]);
  assert.equal(tok.decode(ids), ' hello!');
});

// ---------- Phase 1: Interleaved vs Half-Split RoPE Equivalence ----------
test('Phase 1: interleaved RoPE matches half-split RoPE under Llama weight permutation', () => {
  const headSize = 8;
  const vecHalf = Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  // Permute [a0,a1,a2,a3, b0,b1,b2,b3] -> [a0,b0, a1,b1, a2,b2, a3,b3]
  const vecInterleaved = Float32Array.from([1, 5, 2, 6, 3, 7, 4, 8]);
  const outHalf = rotary(vecHalf, 7, headSize, 10000, 'half');
  const outInter = rotary(vecInterleaved, 7, headSize, 10000, 'interleaved');
  for (let i = 0; i < headSize / 2; i++) {
    assert.ok(Math.abs(outHalf[i] - outInter[2 * i]) < 1e-6);
    assert.ok(Math.abs(outHalf[i + headSize / 2] - outInter[2 * i + 1]) < 1e-6);
  }
});

// ---------- Phase 2: Native Quantized Kernel Parity vs Phase 0 Reference ----------
test('Phase 2: native C++ quantized kernels match Phase 0 reference dequantizer for all types', { skip: !NATIVE_BUILT && 'Native addon not built (run npm run build:native)' }, () => {
  const native = cpuKernel('native');
  assert.ok(typeof native.matvecQuant === 'function');
  assert.ok(typeof native.openMmap === 'function');
  const info = native.kernelInfo();
  assert.ok(['avx2', 'neon', 'scalar'].includes(info.simd));
  assert.ok(info.threads >= 1);

  const gguf = GgufFile.open(REF_GGUF);
  const mmapHandle = native.openMmap(REF_GGUF);
  try {
    // Supported fast native types from ref.gguf
    const checks = [
      ['t.F32', 0, 1e-5],
      ['t.F16', 1, 1e-5],
      ['t.BF16', 30, 1e-5],
      ['t.Q4_0', 2, 0.005],
      ['t.Q5_0', 6, 0.005],
      ['t.Q8_0', 8, 0.005],
      ['t.Q4_K', 12, 0.005],
      ['t.Q5_K', 13, 0.005],
      ['t.Q6_K', 14, 0.005],
    ];
    for (const [name, typeId, normTol] of checks) {
      const t = gguf.tensorByName.get(name);
      assert.ok(t, `Missing reference tensor ${name}`);
      const cols = t.dims[0];
      const rows = t.elements / cols;
      const refWeights = gguf.readFloat32(name);
      const input = Float32Array.from({ length: cols }, (_, i) => Math.sin(i * 0.17 + 0.3));
      const xNorm = Math.hypot(...input);

      // Exact float64 reference dot product against Phase 0 dequantized weights
      const expected = new Float32Array(rows);
      const rowNorms = new Float64Array(rows);
      for (let r = 0; r < rows; r++) {
        let sum = 0, wSq = 0;
        for (let c = 0; c < cols; c++) {
          const wv = refWeights[r * cols + c];
          sum += wv * input[c];
          wSq += wv * wv;
        }
        expected[r] = sum;
        rowNorms[r] = Math.sqrt(wSq);
      }

      // 1. Direct Uint8Array matvecQuant
      const raw = gguf.readRaw(name);
      const actualBuf = native.matvecQuant(raw, input, rows, cols, typeId);
      // 2. Zero-copy mmap matvecMmap
      const actualMmap = native.matvecMmap(mmapHandle, t.offset, rows, cols, typeId, input);
      // 3. Batched mmap matmulMmap (batch = 2)
      const batchIn = new Float32Array(cols * 2);
      batchIn.set(input, 0);
      batchIn.set(input, cols);
      const actualBatch = native.matmulMmap(mmapHandle, t.offset, rows, cols, typeId, batchIn, 2);

      for (let r = 0; r < rows; r++) {
        const bound = Math.max(1e-6, rowNorms[r] * xNorm);
        assert.ok(Math.abs(actualBuf[r] - expected[r]) / bound <= normTol,
          `${name} matvecQuant mismatch at row ${r}: got ${actualBuf[r]}, expected ${expected[r]}, bound=${bound}`);
        assert.equal(actualMmap[r], actualBuf[r], `${name} mmap != buffer`);
        assert.equal(actualBatch[r], actualMmap[r], `${name} batch[0] != matvec`);
        assert.equal(actualBatch[rows + r], actualMmap[r], `${name} batch[1] != matvec`);
      }
    }
  } finally {
    native.closeMmap(mmapHandle);
    gguf.close();
  }
});

// ---------- Phase 1 + 2 + 3: End-to-End Synthetic GGUF Model (JS, Native mmap, Batched, Q8 KV) ----------
test('Phase 1–3: synthetic Qwen2 GGUF loads end-to-end, matches native mmap, batched prefill, and 8-bit KV cache', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'keyo-gguf-e2e-'));
  try {
    const vocab = 32, hidden = 32, heads = 4, kvHeads = 2, headSize = 8, inter = 64, layers = 2;
    const det = (n, seed) => Array.from({ length: n }, (_, i) => Math.sin((i + 1) * 0.13 + seed) * 0.15);
    const ones = n => Array.from({ length: n }, () => 1.0);
    const zeros = n => Array.from({ length: n }, () => 0.0);

    const tokens = ['<|endoftext|>', '<|im_start|>', '<|im_end|>'];
    for (let i = 3; i < vocab; i++) tokens.push(String.fromCharCode(94 + i));

    const tensors = [
      { name: 'token_embd.weight', dims: [hidden, vocab], typeId: 0, data: f32Bytes(det(vocab * hidden, 1)) },
      { name: 'output_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
    ];
    for (let l = 0; l < layers; l++) {
      tensors.push(
        { name: `blk.${l}.attn_norm.weight`, dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: `blk.${l}.ffn_norm.weight`, dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: `blk.${l}.attn_q.weight`, dims: [hidden, hidden], typeId: 0, data: f32Bytes(det(hidden * hidden, 10 + l)) },
        { name: `blk.${l}.attn_q.bias`, dims: [hidden], typeId: 0, data: f32Bytes(zeros(hidden)) },
        { name: `blk.${l}.attn_k.weight`, dims: [hidden, kvHeads * headSize], typeId: 0, data: f32Bytes(det(hidden * kvHeads * headSize, 20 + l)) },
        { name: `blk.${l}.attn_k.bias`, dims: [kvHeads * headSize], typeId: 0, data: f32Bytes(zeros(kvHeads * headSize)) },
        { name: `blk.${l}.attn_v.weight`, dims: [hidden, kvHeads * headSize], typeId: 0, data: f32Bytes(det(hidden * kvHeads * headSize, 30 + l)) },
        { name: `blk.${l}.attn_v.bias`, dims: [kvHeads * headSize], typeId: 0, data: f32Bytes(zeros(kvHeads * headSize)) },
        { name: `blk.${l}.attn_output.weight`, dims: [hidden, hidden], typeId: 0, data: f32Bytes(det(hidden * hidden, 40 + l)) },
        { name: `blk.${l}.ffn_gate.weight`, dims: [hidden, inter], typeId: 0, data: f32Bytes(det(hidden * inter, 50 + l)) },
        { name: `blk.${l}.ffn_up.weight`, dims: [hidden, inter], typeId: 0, data: f32Bytes(det(hidden * inter, 60 + l)) },
        { name: `blk.${l}.ffn_down.weight`, dims: [inter, hidden], typeId: 0, data: f32Bytes(det(inter * hidden, 70 + l)) },
      );
    }

    const ggufPath = path.join(dir, 'tiny-qwen2.gguf');
    writeFileSync(ggufPath, ggufBytes({
      metadata: [
        ['general.architecture', 'string', 'qwen2'],
        ['qwen2.embedding_length', 'u32', hidden],
        ['qwen2.block_count', 'u32', layers],
        ['qwen2.attention.head_count', 'u32', heads],
        ['qwen2.attention.head_count_kv', 'u32', kvHeads],
        ['qwen2.feed_forward_length', 'u32', inter],
        ['qwen2.context_length', 'u32', 1024],
        ['qwen2.rope.freq_base', 'f32', 1000000],
        ['qwen2.attention.layer_norm_rms_epsilon', 'f32', 1e-6],
        ['tokenizer.ggml.model', 'string', 'gpt2'],
        ['tokenizer.ggml.pre', 'string', 'qwen2'],
        ['tokenizer.ggml.tokens', 'strings', tokens],
        ['tokenizer.ggml.merges', 'strings', []],
        ['tokenizer.ggml.eos_token_id', 'u32', 0],
        ['tokenizer.chat_template', 'string', `{% for m in messages %}<|im_start|>{{ m.role }}\n{{ m.content }}<|im_end|>\n{% endfor %}<|im_start|>assistant\n`],
      ],
      tensors,
    }));

    const jsEngine = await KeyoEngine.load(ggufPath, { kernel: 'javascript', maxContext: 1024 });
    const batchKernel = NATIVE_BUILT ? 'native' : 'javascript';
    const batchEngine = await KeyoEngine.load(ggufPath, { kernel: batchKernel, maxContext: 1024 });
    const q8KvEngine = await KeyoEngine.load(ggufPath, { kernel: batchKernel, maxContext: 1024, kvCacheQuant: 'q8_0' });
    try {
      assert.equal(jsEngine.info().format, 'gguf');
      assert.equal(jsEngine.info().context_limit, 1024);
      if (NATIVE_BUILT) {
        assert.equal(batchEngine.info().storage, 'mmap');
        assert.equal(batchEngine.info().cpu_kernel, 'native');
      }
      assert.equal(q8KvEngine.info().kv_cache, 'q8_0');

      const promptIds = [3, 4, 5, 6, 7];

      // Sequential JS forward
      const cSeq = jsEngine.cache();
      let logitsSeq;
      for (let i = 0; i < promptIds.length; i++) {
        logitsSeq = jsEngine.forward(promptIds[i], cSeq, () => {}, i === promptIds.length - 1);
      }

      // Batched forward (native mmap when built, JS fallback otherwise)
      const cBatch = batchEngine.cache();
      const logitsBatch = batchEngine.forwardBatch(promptIds, cBatch, () => {}, true);

      // 8-bit KV cache forward
      const cQ8 = q8KvEngine.cache();
      const logitsQ8 = q8KvEngine.forwardBatch(promptIds, cQ8, () => {}, true);

      let maxDiffBatch = 0, maxDiffQ8 = 0;
      for (let i = 0; i < vocab; i++) {
        maxDiffBatch = Math.max(maxDiffBatch, Math.abs(logitsSeq[i] - logitsBatch[i]));
        maxDiffQ8 = Math.max(maxDiffQ8, Math.abs(logitsSeq[i] - logitsQ8[i]));
      }
      assert.ok(maxDiffBatch < 1e-5, `Batched forward diverged from sequential JS: maxDiff=${maxDiffBatch}`);
      assert.ok(maxDiffQ8 < 1e-2, `8-bit KV cache diverged too much: maxDiff=${maxDiffQ8}`);

      // Verify end-to-end chatPrompt + generate
      const formatted = batchEngine.chatPrompt([{ role: 'user', content: 'abc' }]);
      assert.equal(formatted, '<|im_start|>user\nabc<|im_end|>\n<|im_start|>assistant\n');
      const events = [];
      for await (const ev of batchEngine.generate('abc', { maxTokens: 4 })) events.push(ev);
      assert.equal(events.at(-1).type, 'done');
      assert.ok(events.at(-1).usage.completion_tokens >= 1);
    } finally {
      jsEngine.close();
      batchEngine.close();
      q8KvEngine.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
