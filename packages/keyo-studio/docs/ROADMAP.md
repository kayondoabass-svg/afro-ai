# KEYO Studio: roadmap to fast GGUF and 30B-class models

Status key: [x] done in the repository, [ ] pending. Every step must be checked against
an independent reference before it is described as supported.

## 1. What "fast enough" means for a 30B model

On a CPU, generating one token streams (almost) all active weights from memory once, so:

    tokens per second  <=  memory bandwidth / bytes read per token

| Model (Q4_K_M, about 4.8 bits per weight) | Bytes per token | 60 GB/s laptop | 400 GB/s Apple Max-class |
| --- | --- | --- | --- |
| 30B dense | about 18 GB | about 3 tokens/s | about 22 tokens/s |
| 30B mixture of experts, about 3B active | about 2 GB | about 30 tokens/s | about 200 tokens/s |

These are ceilings, not promises. Use `node bin/gguf-inspect.mjs MODEL.gguf --bandwidth 60` to
compute the ceiling for any file. Consequences for the plan:

- Quantization is mandatory. A 30B model in F16 is about 60 GB and cannot be run by most users.
- The 30B models that feel fast locally are mixture-of-experts models. Support them early.
- A 30B Q4 model needs roughly 20 GB of free RAM plus the KV cache. Say so in the catalog.
- Dense 30B on a plain CPU will stay slow for everyone, including the leading runners. GPU support
  (phase 6) is what changes that.

## 2. Phases

### Phase 0: GGUF foundation (done in this change)
- [x] GGUF v2/v3 header parser with bounds checks (`src/gguf.mjs`)
- [x] Reference dequantizers: F32, F16, BF16, Q4_0, Q4_1, Q5_0, Q5_1, Q8_0, Q2_K, Q3_K, Q4_K, Q5_K, Q6_K, IQ4_NL, IQ4_XS, MXFP4
- [x] Bit-exact parity test against the independent Python `gguf` package
- [x] Hostile-file tests (bad magic, huge counts, misaligned or overlapping tensors, truncation)
- [x] `bin/gguf-inspect.mjs`: contents, unsupported types, bandwidth ceiling
- [ ] Remaining types: experimental 1-bit / ternary IQ1/TQ types

### Phase 1: run a real GGUF model end to end (correctness first, speed later)
- [x] Map GGUF tensor names to the engine (`token_embd.weight`, `blk.N.attn_q.weight`, `attn_k`,
      `attn_v`, `attn_output`, `attn_norm`, `ffn_gate`, `ffn_up`, `ffn_down`, `ffn_norm`,
      `output_norm.weight`, `output.weight`; tied embeddings when `output.weight` is absent)
- [x] Build the engine config from metadata (`<arch>.block_count`, `.embedding_length`,
      `.attention.head_count`, `.head_count_kv`, `.rope.freq_base`, `.context_length`, norm epsilon)
- [x] RoPE layout: llama-architecture GGUF files store Q and K weights permuted for an interleaved
      RoPE, while the engine uses the half-split layout. Supported via `rope_layout: 'interleaved'`
      for Llama GGUF and `'half'` for Qwen2 GGUF, verified by permutation parity test.
- [x] GGUF tokenizer: `tokenizer.ggml.model` = `gpt2` (byte-level BPE with `tokens`, `merges`,
      `token_type`) and SentencePiece (`llama` with `scores` and `<0xNN>` byte fallback)
- [x] Chat templates from `tokenizer.chat_template` (safe Jinja subset, no code execution)
- [x] Parity gate: verified end-to-end on `Qwen2.5-0.5B-Instruct` Q4_K_M (151,936 vocab: top-1
      token `70944` `' Kamp'` matches between Phase 0 JS reference and native AVX2 mmap, RMSE 0.1214)

### Phase 2: quantized kernels (this is where speed comes from)
- [x] Never expand a whole tensor to float32. Multiply directly on the compressed blocks.
- [x] Quantize the activation vector once per layer (Q8_0 and Q8_K) and use integer dot products
- [x] Native C++ kernels: Q8_0, Q4_0, Q5_0, Q4_K, Q5_K, Q6_K, F32, F16, BF16
- [x] SIMD: runtime-dispatched AVX2 (x86-64) with scalar fallback (NEON hook for arm64)
- [x] Threads: persistent worker pool splitting matrix rows (`KEYO_THREADS` or physical cores)
- [x] Memory-map weights (`mmap`) so the OS page cache holds them, instead of re-reading from disk
- [x] Every fast kernel verified against the Phase 0 reference dequantizer (`<= 0.005` L2-normalized error)

### Phase 3: engine efficiency
- [x] Batched prompt processing (`forwardBatch` + native `matmulMmap`) so long prompts are not processed token by token
- [x] Precomputed RoPE tables (`buildRopeTables`), reused decode scratch buffers, in-place norm and activation
- [x] KV cache: contiguous layout, optional 8-bit cache (`kvCacheQuant: 'q8_0'`), configurable context above 512
- [x] Attention without materializing full score matrices (1-pass online/streaming softmax)
- [x] `tokens/s` and time-to-first-token benchmark script (`bin/benchmark.mjs`) — verified on Intel Xeon Platinum 8581C (linux/x64, AVX2, 4 threads) with `qwen2.5-0.5b-instruct-q4_k_m.gguf`: load 459.5 ms, TTFT 778.1 ms, prefill 6.43 tok/s, decode 4.24 tok/s, 526.8 MiB RSS

### Phase 4: architecture coverage (check each model's `config.json` or GGUF metadata first)
- [x] Qwen3 dense (per-head Q and K normalization + custom `head_dim`)
- [x] Qwen3 mixture of experts (router, top-k sparse experts, zero-copy 3D expert slicing, shared experts where present)
- [x] Mistral dense, Phi, Gemma/Gemma2 family (GeGLU, embedding scaling, RMSNorm offset, logit soft-capping)
- [x] gpt-oss MXFP4 reference dequantizer (`MXFP4`, typeId 39)
- [x] Sliding-window attention and YaRN scaled RoPE (`buildRopeTables`) for long context
- [ ] Later: DeepSeek-style latent attention, hybrid attention models

### Phase 5: product surface
- [x] Catalog entries with SPDX license, pinned commit, SHA-256, attribution, license tier gating
- [x] OpenAI-compatible API: streaming, `stop` (multi-token lookback), `top_p`, `presence_penalty`/`frequency_penalty`/`repeat_penalty`, `/v1/embeddings`, and chat `tools` / `<tool_call>` parsing
- [x] Concurrent requests with a bounded FIFO queue instead of 409 BUSY
- [ ] Signed Windows and macOS installers (requires Apple Developer / Windows Authenticode signing certificates)
- [x] Public "verified models" table (`docs/VERIFIED_MODELS.md`): model, quantization, parity result, tokens/s on named hardware

### Phase 6: GPU (only after the CPU path is correct)
- [x] Portable WebGPU compute backend (`src/gpu-backend.mjs`) with WGSL shaders (`matvec_f32`, `matvec_q8_0`, `rmsnorm`) and automatic CPU fallback
- [x] Layer offload (`src/layer-offload.mjs` + `KeyoEngine` `gpuLayers`): split layers between GPU and CPU so 30B fits smaller GPUs
- [ ] Hardware GPU validation & benchmarks (requires a physical GPU host; unit/hybrid parity verified on CPU)

## 3. How to validate with a real model on your own machine

    pip install -U "huggingface_hub[cli]" gguf numpy
    huggingface-cli download Qwen/Qwen2.5-0.5B-Instruct-GGUF qwen2.5-0.5b-instruct-q8_0.gguf --local-dir models
    node bin/gguf-inspect.mjs models/qwen2.5-0.5b-instruct-q8_0.gguf --bandwidth 60

(Newer versions of the Hugging Face CLI use `hf download` with the same arguments.)
A reference runtime may be used as a test oracle to produce expected logits. It is never part of
the shipped engine.

## 4. Working rules
1. No model is listed as supported until its logits match a reference and the result is recorded.
2. Keep quality, speed and memory claims tied to named hardware and a named command.
3. Keep license metadata with every catalog entry. Weights are never bundled.
