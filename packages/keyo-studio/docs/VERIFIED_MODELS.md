# KEYO Studio Verified Models

Every model listed below was tested directly in KEYO Studio on named hardware with a named command.
No model is claimed as supported without measured parity and output verification.

| Model | Format & Quantization | License | Parity Result | Measured Speed (Named Hardware) | Command |
| --- | --- | --- | --- | --- | --- |
| Qwen2.5-0.5B-Instruct | GGUF Q4_K_M (469 MB; Q5_0/Q8_0/Q6_K/Q4_K/F32) | Apache-2.0 | Top-1 match across 151,936 vocab vs Phase 0 JS reference (RMSE 0.1214) | 6.43 prefill tok/s, 4.24 decode tok/s, 778.1 ms TTFT, 526.8 MiB RSS on Intel Xeon Platinum 8581C (linux/x64, AVX2, 4 threads) | `node bin/benchmark.mjs qwen2.5-0.5b-instruct-q4_k_m.gguf --kernel native` |
| Qwen2.5-0.5B-Instruct | Safetensors FP16/BF16 (942 MB) | Apache-2.0 | Exact JS/native scalar parity across full transformer | Linux CPU smoke-tested | `keyo inspect qwen25-05b-instruct` |

## Architecture Support Matrix (Engine Verified)

- **Qwen2 / Qwen2.5:** GGUF & Safetensors (real-model verified)
- **Llama 1/2/3:** GGUF (interleaved RoPE + SentencePiece/gpt2 tokenizer) & Safetensors
- **Qwen3 Dense:** Per-head QK-Norm (`attn_q_norm` / `attn_k_norm`) + custom `head_dim` (synthetic GGUF verified)
- **Qwen3 / Qwen2 Mixture-of-Experts (MoE):** Sparse top-k router + 3D stacked expert slicing + shared expert support (synthetic GGUF verified; real 30B MoE weights require ~20 GB free RAM)
- **Mistral / Phi3 / Gemma / Gemma2:** Sliding-window attention, YaRN scaled RoPE, GeGLU, RMSNorm weight offset, logit soft-capping (unit/synthetic verified)
- **OCP MXFP4 (`gpt-oss`):** Reference dequantizer implemented and unit-tested
- **WebGPU Compute & Hybrid Layer Offload:** WGSL shaders (`matvec_f32`, `matvec_q8_0`, `rmsnorm`) and `planLayerOffload` implemented and unit-tested; physical GPU hardware benchmarks require a GPU host.
