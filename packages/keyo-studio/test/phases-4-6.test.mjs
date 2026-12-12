import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { KeyoEngine } from '../src/engine.mjs';
import { dequantize } from '../src/gguf-quant.mjs';
import { buildRopeTables } from '../src/math.mjs';
import { startServer } from '../src/server.mjs';
import { WGSL_SHADERS, WebGpuBackend, detectGpuAdapter } from '../src/gpu-backend.mjs';
import { planLayerOffload } from '../src/layer-offload.mjs';
import { ggufBytes, f32Bytes } from './gguf-fixture.mjs';
import { writeFixture } from './fixture.mjs';

const det = (n, seed) => Array.from({ length: n }, (_, i) => Math.sin((i + 1) * 0.13 + seed) * 0.15);
const ones = n => Array.from({ length: n }, () => 1.0);

// ---------- Phase 4: MXFP4 Dequantizer ----------
test('Phase 4: MXFP4 (E2M1 + E8M0) dequantizes exact FP4 values', () => {
  // 1 block = 32 elements = 17 bytes: [exponent=127 (scale=1.0), 16 packed bytes]
  const raw = new Uint8Array(17);
  raw[0] = 127; // scale = 2^(127-127) = 1.0
  // byte 0: lo=2 (1.0), hi=10 (-1.0) => (10 << 4) | 2 = 0xA2
  raw[1] = (10 << 4) | 2;
  // byte 1: lo=7 (6.0), hi=15 (-6.0) => (15 << 4) | 7 = 0xF7
  raw[2] = (15 << 4) | 7;
  const out = dequantize('MXFP4', raw, 32);
  assert.equal(out[0], 1.0);
  assert.equal(out[16], -1.0);
  assert.equal(out[1], 6.0);
  assert.equal(out[17], -6.0);
  assert.equal(out[2], 0.0);
});

// ---------- Phase 4: YaRN Scaled RoPE ----------
test('Phase 4: YaRN scaled RoPE computes scaled cos/sin tables with mscale', () => {
  const base = buildRopeTables(16, 8, 10000, null);
  const yarn = buildRopeTables(16, 8, 10000, { factor: 4, original_context_length: 4096 });
  assert.ok(yarn.mscale > 1.0);
  assert.equal(yarn.cos.length, base.cos.length);
  assert.notEqual(yarn.cos[4 * 4 + 3], base.cos[4 * 4 + 3]);
});

// ---------- Phase 4: Qwen3 Dense (QK-Norm + custom head_dim) & Qwen3-MoE (3D stacked experts) ----------
test('Phase 4: Qwen3 dense (QK-Norm + custom head_dim) and Qwen3-MoE (3D stacked top-k experts) run end-to-end', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'keyo-p4-'));
  try {
    const vocab = 16, hidden = 16, heads = 4, kvHeads = 2, headDim = 8, qDim = heads * headDim, kvDim = kvHeads * headDim;
    const inter = 32, moeInter = 16, numExperts = 4, activeExperts = 2, layers = 1;
    const tokens = ['<|endoftext|>', '<|im_start|>', '<|im_end|>'];
    for (let i = 3; i < vocab; i++) tokens.push(String.fromCharCode(94 + i));

    // 1. Qwen3 Dense (custom headDim=8 while hidden/heads=4!)
    const q3Path = path.join(dir, 'tiny-qwen3.gguf');
    writeFileSync(q3Path, ggufBytes({
      metadata: [
        ['general.architecture', 'string', 'qwen3'],
        ['qwen3.embedding_length', 'u32', hidden],
        ['qwen3.block_count', 'u32', layers],
        ['qwen3.attention.head_count', 'u32', heads],
        ['qwen3.attention.head_count_kv', 'u32', kvHeads],
        ['qwen3.attention.key_length', 'u32', headDim],
        ['qwen3.feed_forward_length', 'u32', inter],
        ['qwen3.context_length', 'u32', 512],
        ['qwen3.rope.freq_base', 'f32', 1000000],
        ['qwen3.attention.layer_norm_rms_epsilon', 'f32', 1e-6],
        ['tokenizer.ggml.model', 'string', 'gpt2'],
        ['tokenizer.ggml.tokens', 'strings', tokens],
        ['tokenizer.ggml.merges', 'strings', []],
        ['tokenizer.ggml.eos_token_id', 'u32', 0],
      ],
      tensors: [
        { name: 'token_embd.weight', dims: [hidden, vocab], typeId: 0, data: f32Bytes(det(vocab * hidden, 1)) },
        { name: 'output_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: 'blk.0.attn_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: 'blk.0.ffn_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: 'blk.0.attn_q_norm.weight', dims: [headDim], typeId: 0, data: f32Bytes(ones(headDim)) },
        { name: 'blk.0.attn_k_norm.weight', dims: [headDim], typeId: 0, data: f32Bytes(ones(headDim)) },
        { name: 'blk.0.attn_q.weight', dims: [hidden, qDim], typeId: 0, data: f32Bytes(det(hidden * qDim, 2)) },
        { name: 'blk.0.attn_k.weight', dims: [hidden, kvDim], typeId: 0, data: f32Bytes(det(hidden * kvDim, 3)) },
        { name: 'blk.0.attn_v.weight', dims: [hidden, kvDim], typeId: 0, data: f32Bytes(det(hidden * kvDim, 4)) },
        { name: 'blk.0.attn_output.weight', dims: [qDim, hidden], typeId: 0, data: f32Bytes(det(qDim * hidden, 5)) },
        { name: 'blk.0.ffn_gate.weight', dims: [hidden, inter], typeId: 0, data: f32Bytes(det(hidden * inter, 6)) },
        { name: 'blk.0.ffn_up.weight', dims: [hidden, inter], typeId: 0, data: f32Bytes(det(hidden * inter, 7)) },
        { name: 'blk.0.ffn_down.weight', dims: [inter, hidden], typeId: 0, data: f32Bytes(det(inter * hidden, 8)) },
      ],
    }));

    const q3 = await KeyoEngine.load(q3Path, { kernel: 'javascript' });
    try {
      assert.equal(q3.info().architecture, 'qwen3');
      const c1 = q3.cache(), c2 = q3.cache();
      const l1 = q3.forward(3, c1);
      const l2 = q3.forwardBatch([3], c2);
      assert.equal(l1.length, vocab);
      assert.ok(l1.every(Number.isFinite));
      for (let i = 0; i < vocab; i++) assert.ok(Math.abs(l1[i] - l2[i]) < 1e-6);
    } finally { q3.close(); }

    // 2. Qwen3-MoE with 3D stacked experts + sliding window + YaRN
    const moePath = path.join(dir, 'tiny-qwen3moe.gguf');
    writeFileSync(moePath, ggufBytes({
      metadata: [
        ['general.architecture', 'string', 'qwen3moe'],
        ['qwen3moe.embedding_length', 'u32', hidden],
        ['qwen3moe.block_count', 'u32', layers],
        ['qwen3moe.attention.head_count', 'u32', heads],
        ['qwen3moe.attention.head_count_kv', 'u32', kvHeads],
        ['qwen3moe.attention.key_length', 'u32', headDim],
        ['qwen3moe.attention.sliding_window', 'u32', 128],
        ['qwen3moe.expert_count', 'u32', numExperts],
        ['qwen3moe.expert_used_count', 'u32', activeExperts],
        ['qwen3moe.expert_feed_forward_length', 'u32', moeInter],
        ['qwen3moe.context_length', 'u32', 2048],
        ['qwen3moe.rope.freq_base', 'f32', 1000000],
        ['qwen3moe.rope.scaling.type', 'string', 'yarn'],
        ['qwen3moe.rope.scaling.factor', 'f32', 2.0],
        ['qwen3moe.attention.layer_norm_rms_epsilon', 'f32', 1e-6],
        ['tokenizer.ggml.model', 'string', 'gpt2'],
        ['tokenizer.ggml.tokens', 'strings', tokens],
        ['tokenizer.ggml.merges', 'strings', []],
        ['tokenizer.ggml.eos_token_id', 'u32', 0],
      ],
      tensors: [
        { name: 'token_embd.weight', dims: [hidden, vocab], typeId: 0, data: f32Bytes(det(vocab * hidden, 1)) },
        { name: 'output_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: 'blk.0.attn_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: 'blk.0.ffn_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: 'blk.0.attn_q_norm.weight', dims: [headDim], typeId: 0, data: f32Bytes(ones(headDim)) },
        { name: 'blk.0.attn_k_norm.weight', dims: [headDim], typeId: 0, data: f32Bytes(ones(headDim)) },
        { name: 'blk.0.attn_q.weight', dims: [hidden, qDim], typeId: 0, data: f32Bytes(det(hidden * qDim, 2)) },
        { name: 'blk.0.attn_k.weight', dims: [hidden, kvDim], typeId: 0, data: f32Bytes(det(hidden * kvDim, 3)) },
        { name: 'blk.0.attn_v.weight', dims: [hidden, kvDim], typeId: 0, data: f32Bytes(det(hidden * kvDim, 4)) },
        { name: 'blk.0.attn_output.weight', dims: [qDim, hidden], typeId: 0, data: f32Bytes(det(qDim * hidden, 5)) },
        { name: 'blk.0.ffn_gate_inp.weight', dims: [hidden, numExperts], typeId: 0, data: f32Bytes(det(hidden * numExperts, 9)) },
        { name: 'blk.0.ffn_gate_exps.weight', dims: [hidden, moeInter, numExperts], typeId: 0, data: f32Bytes(det(hidden * moeInter * numExperts, 10)) },
        { name: 'blk.0.ffn_up_exps.weight', dims: [hidden, moeInter, numExperts], typeId: 0, data: f32Bytes(det(hidden * moeInter * numExperts, 11)) },
        { name: 'blk.0.ffn_down_exps.weight', dims: [moeInter, hidden, numExperts], typeId: 0, data: f32Bytes(det(moeInter * hidden * numExperts, 12)) },
      ],
    }));

    const moe = await KeyoEngine.load(moePath, { kernel: 'javascript' });
    try {
      const info = moe.info();
      assert.equal(info.architecture, 'qwen3moe');
      assert.equal(info.num_experts, 4);
      assert.equal(info.active_experts, 2);
      assert.equal(info.sliding_window, 128);

      const cSeq = moe.cache(), cBatch = moe.cache();
      moe.forward(3, cSeq, () => {}, false);
      const lSeq = moe.forward(4, cSeq, () => {}, true);
      const lBatch = moe.forwardBatch([3, 4], cBatch, () => {}, true);
      for (let i = 0; i < vocab; i++) assert.ok(Math.abs(lSeq[i] - lBatch[i]) < 1e-5);
    } finally { moe.close(); }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- Phase 5: OpenAI-Compatible API (/v1/embeddings, Queue, stop, top_p, penalties) ----------
test('Phase 5: server supports /v1/embeddings, concurrent FIFO queue, stop sequences, top_p and penalties', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'keyo-p5-'));
  await writeFixture(directory);
  const token = 'phase5-unit-test-token-not-a-real-secret';
  const runner = await startServer({ directory, token, port: 0 });
  const base = `http://127.0.0.1:${runner.port}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = (url, body) => fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    // 1. /v1/embeddings (batch)
    const embRes = await post('/v1/embeddings', { input: ['x', 'xx'] });
    assert.equal(embRes.status, 200);
    const embJson = await embRes.json();
    assert.equal(embJson.object, 'list');
    assert.equal(embJson.data.length, 2);
    const norm = Math.hypot(...embJson.data[0].embedding);
    assert.ok(Math.abs(norm - 1.0) < 1e-4, `Expected L2-normalized embedding, got norm=${norm}`);

    // 2. Concurrent requests are queued instead of 409 BUSY
    const [r1, r2, r3] = await Promise.all([
      post('/v1/completions', { prompt: 'x', max_tokens: 3 }),
      post('/v1/completions', { prompt: 'x', max_tokens: 3 }),
      post('/v1/completions', { prompt: 'x', max_tokens: 2 }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    assert.equal((await r1.json()).choices[0].text, 'aaa');
    assert.equal((await r2.json()).choices[0].text, 'aaa');
    assert.equal((await r3.json()).choices[0].text, 'aa');

    // 3. stop sequence trimming + top_p + penalties
    const stopRes = await post('/v1/completions', { prompt: 'x', max_tokens: 5, stop: ['aa'], top_p: 0.9, presence_penalty: 0.1, frequency_penalty: 0.1, repeat_penalty: 1.05 });
    assert.equal(stopRes.status, 200);
    const stopJson = await stopRes.json();
    assert.equal(stopJson.choices[0].text, '');
    assert.equal(stopJson.choices[0].finish_reason, 'stop');
  } finally {
    await runner.close();
    await rm(directory, { recursive: true, force: true });
  }
});

// ---------- Phase 6: WebGPU Shaders, Layer Offload Plan, and Hybrid CPU/GPU Execution ----------
test('Phase 6: WebGPU shaders, 30B layer offload planner, and hybrid CPU/GPU execution match CPU', async () => {
  assert.ok(WGSL_SHADERS.matvec_f32.includes('@compute'));
  assert.ok(WGSL_SHADERS.matvec_q8_0.includes('@compute'));
  assert.ok(WGSL_SHADERS.rmsnorm.includes('@compute'));

  const detected = await detectGpuAdapter();
  assert.equal(typeof detected.available, 'boolean');

  // 30B Q4 model (~48 layers x 400 MB = 19.2 GB) on an 8 GB VRAM GPU -> 17 GPU layers + 31 CPU layers
  const plan = planLayerOffload({
    layers: 48,
    avgLayerBytes: 400 * 1024 * 1024,
    vramBudgetBytes: 8 * 1024 * 1024 * 1024,
    requestedGpuLayers: -1,
    gpuAvailable: true,
  });
  assert.equal(plan.mode, 'hybrid-gpu-cpu');
  assert.equal(plan.gpuLayers, 17);
  assert.equal(plan.cpuLayers, 31);

  // Hybrid execution parity: layer 0 on WebGpuBackend, layer 1 on CPU matches CPU-only identically
  const dir = mkdtempSync(path.join(os.tmpdir(), 'keyo-p6-'));
  try {
    const vocab = 16, hidden = 16, heads = 2, kvHeads = 2, headSize = 8, inter = 32, layers = 2;
    const tokens = ['<|endoftext|>'];
    for (let i = 1; i < vocab; i++) tokens.push(String.fromCharCode(96 + i));
    const tensors = [
      { name: 'token_embd.weight', dims: [hidden, vocab], typeId: 0, data: f32Bytes(det(vocab * hidden, 1)) },
      { name: 'output_norm.weight', dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
    ];
    for (let l = 0; l < layers; l++) {
      tensors.push(
        { name: `blk.${l}.attn_norm.weight`, dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: `blk.${l}.ffn_norm.weight`, dims: [hidden], typeId: 0, data: f32Bytes(ones(hidden)) },
        { name: `blk.${l}.attn_q.weight`, dims: [hidden, hidden], typeId: 0, data: f32Bytes(det(hidden * hidden, 10 + l)) },
        { name: `blk.${l}.attn_k.weight`, dims: [hidden, hidden], typeId: 0, data: f32Bytes(det(hidden * hidden, 20 + l)) },
        { name: `blk.${l}.attn_v.weight`, dims: [hidden, hidden], typeId: 0, data: f32Bytes(det(hidden * hidden, 30 + l)) },
        { name: `blk.${l}.attn_output.weight`, dims: [hidden, hidden], typeId: 0, data: f32Bytes(det(hidden * hidden, 40 + l)) },
        { name: `blk.${l}.ffn_gate.weight`, dims: [hidden, inter], typeId: 0, data: f32Bytes(det(hidden * inter, 50 + l)) },
        { name: `blk.${l}.ffn_up.weight`, dims: [hidden, inter], typeId: 0, data: f32Bytes(det(hidden * inter, 60 + l)) },
        { name: `blk.${l}.ffn_down.weight`, dims: [inter, hidden], typeId: 0, data: f32Bytes(det(inter * hidden, 70 + l)) },
      );
    }
    const ggufPath = path.join(dir, 'tiny-hybrid.gguf');
    writeFileSync(ggufPath, ggufBytes({
      metadata: [
        ['general.architecture', 'string', 'qwen2'],
        ['qwen2.embedding_length', 'u32', hidden],
        ['qwen2.block_count', 'u32', layers],
        ['qwen2.attention.head_count', 'u32', heads],
        ['qwen2.attention.head_count_kv', 'u32', kvHeads],
        ['qwen2.feed_forward_length', 'u32', inter],
        ['qwen2.context_length', 'u32', 256],
        ['tokenizer.ggml.model', 'string', 'gpt2'],
        ['tokenizer.ggml.tokens', 'strings', tokens],
        ['tokenizer.ggml.merges', 'strings', []],
        ['tokenizer.ggml.eos_token_id', 'u32', 0],
      ],
      tensors,
    }));

    let gpuCalls = 0;
    const gpuBackend = new WebGpuBackend({
      matvecSync(tensor, vec, out) {
        gpuCalls++;
        return tensor.multiply(vec, () => {}, out);
      },
    }, { backend: 'webgpu', name: 'Test WebGPU Device' });

    const cpuEng = await KeyoEngine.load(ggufPath, { kernel: 'javascript' });
    const hybEng = await KeyoEngine.load(ggufPath, { kernel: 'javascript', gpuLayers: 1, gpuBackend });
    try {
      assert.equal(hybEng.info().engine, 'keyo-hybrid');
      assert.equal(hybEng.info().gpu_layers, 1);
      assert.equal(hybEng.info().gpu_backend, 'webgpu');
      const lCpu = cpuEng.forwardBatch([1, 2], cpuEng.cache(), () => {}, true);
      const lHyb = hybEng.forwardBatch([1, 2], hybEng.cache(), () => {}, true);
      assert.ok(gpuCalls > 0, 'Expected layer 0 projections to execute on GPU backend');
      for (let i = 0; i < vocab; i++) assert.ok(Math.abs(lCpu[i] - lHyb[i]) < 1e-6);
    } finally {
      cpuEng.close();
      hybEng.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
