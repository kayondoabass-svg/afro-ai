# KEYO Studio Verified Models

Every model listed below was tested directly in KEYO Studio on named hardware with a named command.
No model is claimed as supported without measured parity and output verification.

| Model | Format & Quantization | License | Parity Result | Measured Speed (Named Hardware) | Command |
| --- | --- | --- | --- | --- | --- |
| Qwen2.5-0.5B-Instruct | GGUF Q4_K_M (469 MB; Q5_0/Q8_0/Q6_K/Q4_K/F32) | Apache-2.0 | Top-1 match (`70944`), Top-5 overlap 5/5, RMSE 0.12162, max abs diff 0.624198 across 151,936 vocab vs Phase 0 JS reference | **After AVX2+FMA & 4-token tiled prefill:** 37.0–52.96 prefill tok/s, 8.98–11.67 decode tok/s, 350.9–432.4 ms TTFT, 519.5 MiB RSS *(Before: 10.05 prefill tok/s, 4.62 decode tok/s, 1591.9 ms TTFT)* on Intel Xeon Platinum 8581C (linux/x64, AVX2+FMA, 4 threads) | `node bin/benchmark.mjs qwen2.5-0.5b-instruct-q4_k_m.gguf --kernel native --parity` |
| Qwen2.5-0.5B-Instruct | GGUF Q8_0 (644 MiB) | Apache-2.0 | Top-1 match (`7407`), Top-5 overlap 5/5, RMSE 0.112431, max abs diff 0.556423 across 151,936 vocab vs Phase 0 JS reference | 34.93–45.53 prefill tok/s, 10.65 decode tok/s, 351.4–458.1 ms TTFT, 649.4 MiB RSS on Intel Xeon Platinum 8581C (linux/x64, AVX2+FMA, 4 threads) | `node bin/benchmark.mjs qwen2.5-0.5b-instruct-q8_0.gguf --kernel native --parity` |
| Qwen2.5-0.5B-Instruct | Safetensors FP16/BF16 (942 MB) | Apache-2.0 | Exact JS/native scalar parity across full transformer | Linux CPU smoke-tested | `keyo inspect qwen25-05b-instruct` |

## Precision & Build Policy (`FMA` vs Strict Scalar Parity)

- `native/build.mjs` keeps `-ffp-contract=off -fno-fast-math` (GCC/Clang) and `/fp:precise` (Windows MSVC) globally so the exact scalar Safetensors kernel (`multiply`) retains bit-exact parity.
- Quantized GGUF kernels (`Q4_0`, `Q5_0`, `Q8_0`, `Q4_K`, `Q5_K`, `Q6_K`, and `F32`) use runtime-dispatched AVX2+FMA (Linux/macOS x86_64 and Windows MSVC x64) and baseline AArch64 ARM NEON+FMA (Apple Silicon and ARM64 Linux) with 4-token weight-reusing prefill tiles, verified within `1e-4` relative tolerance vs `KEYO_SIMD=scalar` (`test/native-simd.test.mjs`) across Ubuntu, macOS arm64, and Windows x64 in GitHub Actions CI, and `5/5` top-5 overlap on real checkpoints.
- Real-model tok/s benchmarks above are Linux x86_64 measurements; Apple Silicon and Windows real-model throughput numbers are not yet published.
- Set `KEYO_SIMD=scalar` at runtime to force the portable scalar path for A/B benchmarks or debugging.
- External `llama-bench` side-by-side comparison on the same host is still pending (not installed in the build container); speeds above are measured directly with `bin/benchmark.mjs`.

## Architecture Support Matrix (Engine Verified)

- **Qwen2 / Qwen2.5:** GGUF & Safetensors (real-model verified)
- **Llama 1/2/3:** GGUF (interleaved RoPE + SentencePiece/gpt2 tokenizer) & Safetensors
- **Qwen3 Dense:** Per-head QK-Norm (`attn_q_norm` / `attn_k_norm`) + custom `head_dim` (synthetic GGUF verified)
- **Qwen3 / Qwen2 Mixture-of-Experts (MoE):** Sparse top-k router + 3D stacked expert slicing + shared expert support (synthetic GGUF verified; real 30B MoE weights require ~20 GB free RAM)
- **Mistral / Phi3 / Gemma / Gemma2:** Sliding-window attention, YaRN scaled RoPE, GeGLU, RMSNorm weight offset, logit soft-capping (unit/synthetic verified)
- **OCP MXFP4 (`gpt-oss`):** Reference dequantizer implemented and unit-tested
- **WebGPU Compute & Hybrid Layer Offload:** WGSL shaders (`matvec_f32`, `matvec_q8_0`, `rmsnorm`) and `planLayerOffload` implemented and unit-tested; physical GPU hardware benchmarks require a GPU host.
