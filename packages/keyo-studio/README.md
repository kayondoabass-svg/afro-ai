# KEYO Studio 0.3.0-alpha.4 — installers and guided first start

- **Installers:** Windows setup file, macOS disk images (Apple Silicon and Intel) and a Linux AppImage. Portable archives are still provided.
- **Guided first start:** offers one small model (about 1 GB, Apache-2.0), checks disk space, resumes interrupted downloads, verifies the files and opens a chat.
- **Linux compatibility:** the native engine is now built on Ubuntu 22.04, so it needs glibc 2.33 instead of 2.38.
- **Unsigned developer alpha:** read the [install guide](desktop/install-guide.md) before opening a download. No Android APK or iOS app is published.
- **Tested in CI:** each installer format loads a tiny test model and generates text on Windows, macOS and Linux runners. This is not testing on every computer.
- Model support and measured speed are unchanged from 0.3.0-alpha.2; see `docs/VERIFIED_MODELS.md`.

# KEYO Studio LLM/SLM Runner

<img src="desktop/renderer/logo.png" alt="KEYO Studio logo" width="160">

**Ugandan-built by KEYO Technologies**, adding an open-source local AI workspace
to the Afro AI product family. Global rank and African-first status are not yet
independently verified.

## Desktop workspace (developer alpha)

The source includes an Electron desktop interface using the same **KEYO CPU
engine**, not Electron for model inference and not another model runner.
Select a compatible model folder, create/rename/delete local conversations,
stream text completion or supported instruction chat, and cancel generation.
Conversations are saved in the current OS user's app-data folder, with restrictive
Unix directory/file permissions. Administrator access and Windows ACLs remain
subject to OS policies; history is not encrypted.

To develop the desktop app, use **Node.js >=22.12**, install this package's
development dependencies with `npm install`, then `npm run desktop`.
CLI/library use remains Node.js >=20 and has no runtime npm dependencies.
Electron is the desktop window framework; it is not a paid API or our inference engine.
Installers are built by the release workflow and are not yet code signed.

The sidebar includes System, Light and Dark appearance settings and 15 languages.

Public source: https://github.com/kayondoabass-svg/keyo-studio

Latest published release: https://github.com/kayondoabass-svg/keyo-studio/releases

Interface preview (not hosted inference): https://huggingface.co/spaces/kayondoabass/KEYO-Studio

An independent, open-source local inference engine associated with Afro AI.
Transformer computation, attention, KV cache, RoPE, normalization, sampling,
tokenization and model loading are implemented in this package.
No Ollama, llama.cpp, vLLM, ONNX or Transformers runtime is embedded or called.
There are no production dependencies beyond Node.js 20+.

## Platform status

| Platform | Downloads | Status |
| --- | --- | --- |
| Windows x64 | setup.exe or portable ZIP | Unsigned; SmartScreen may warn |
| Linux x64 desktop | AppImage or tar.gz | Unsigned; glibc 2.33 or newer |
| macOS Apple Silicon / Intel | .dmg or ZIP | Ad-hoc signed only; not Apple notarized |
| iOS (iPhone/iPad) | None | No application yet |

See the [install guide](desktop/install-guide.md) for first-run steps on each system.

## Developer CLI: install and run

Download the source package from the Afro AI `/keyo-studio` page:

```sh
npm install -g ./afro-ai-keyo-studio-0.3.0-alpha.4.tgz
keyo --help
keyo models
keyo download qwen25-05b-instruct --accept-license apache-2.0
keyo inspect /path/to/model
keyo chat /path/to/model --prompt "2+2=? Reply with just the number." --max-tokens 4
keyo serve /path/to/model --port 4317
```

Alternatively, run `node bin/keyo.mjs` from this source directory.
The package does **not** install Node or include model weights. First download
Node, then explicitly download a catalogue model or provide your own files.
Model inference then works offline without
an Afro AI account, provider API key, inference credits or network access.

## Model compatibility & GGUF format coverage

KEYO Studio accepts **either**:
1. **A single `.gguf` file** (GGUF v2/v3 with embedded tokenizer metadata and chat template), streamed via `mmap` in native mode or file-backed reads in JavaScript mode; or
2. **A Safetensors model directory** containing `config.json`, `tokenizer.json`, and either `model.safetensors` or an indexed set of shards (`model.safetensors.index.json`, not both).

### GGUF tensor type coverage

| Tensor types | Status |
| --- | --- |
| `F32`, `F16`, `BF16`, `Q4_0`, `Q5_0`, `Q8_0`, `Q2_K`, `Q3_K`, `Q4_K`, `Q5_K`, `Q6_K`, `IQ4_NL`, `IQ4_XS` | **Supported** (JavaScript reference + native C++ quantized kernels; AVX2+FMA on x86_64 Linux/macOS/Windows MSVC and ARM NEON on Apple Silicon/ARM64) |
| `MXFP4` | **Reference dequantizer only** (unit-tested in JS; not a full native quantized matmul kernel) |
| Experimental 1-bit / ternary (`IQ1_*`, `TQ*`) | **Unsupported** (fail explicitly at load/dequant time) |

For Safetensors checkpoints, a single file can be **up to 4 GiB**. Above 256 MiB,
matrix weights remain on disk and are read through a shared 256 KiB scratch
buffer; normalization/bias vectors are capped at 8 MiB. This avoids allocating
the complete multi-gigabyte checkpoint or its float32 equivalent in process RAM.
Smaller files retain the 256 MiB decoded-memory limit. OS file cache, tokenizer,
activations and KV cache are additional memory, not included in the scratch cap.
Loading validates every tensor value and can take tens of seconds. Disk-backed
CPU generation can be slow: prefer short prompts and a small `max_tokens`.
Disk-backed library, CLI and API generation defaults to four output tokens
instead of 32; explicit requests remain capped at 128 and five minutes.
The desktop library sets four output tokens for models larger than 1B and
32 for smaller models. You may reduce the limit further for your first test.

### Experimental sharded checkpoints

Supply `model.safetensors.index.json` with a complete `weight_map` and
`metadata.total_size` (payload bytes). Shard filenames must be flat `.safetensors`
names in that same folder. Missing/extra/duplicate tensors, symlinks, unsafe paths
and false size declarations are rejected. Limits: 128 shards, 8 GiB per shard,
32 GiB total files, 64 GiB decoded-equivalent dimensions, 8 MiB resident vectors
across all shards. Each shard uses a 256 KiB scratch buffer. Model load timeout
is five minutes. Context/output limits remain unchanged.

Synthetic sharded execution is tested. **Actual 7B/14B checkpoints are not yet
certified**, and disk streaming alone does not establish usable generation speed.

### Optional KEYO native CPU kernel

Our own C++/Node-API kernel (`native/kernels.cc`) provides zero-copy `mmap` weight streaming, a persistent hybrid spin-then-sleep thread pool, 4-token weight-reusing tiled prefill, and quantized dot-product kernels for `F32`, `F16`, `BF16`, `Q4_0`, `Q5_0`, `Q8_0`, `Q4_K`, `Q5_K`, and `Q6_K`. It is not a wrapper around another inference runtime; transformer control flow, tokenization, and sampling remain in the inspectable JavaScript engine.

**Hardware & platform support:**
- **Linux / macOS x86_64 (AVX2 + FMA):** Uses runtime-dispatched `__attribute__((target("avx2,fma")))` quantized kernels (`_mm256_fmadd_ps`), while keeping `-ffp-contract=off` globally for bit-exact Safetensors scalar parity. Set `KEYO_SIMD=scalar` to force the scalar path for A/B testing.
- **Apple Silicon (arm64) & ARM Linux (ARM NEON + FMA):** Uses baseline AArch64 NEON quantized kernels (`vmull_s8`/`vpaddlq_s16`/`vfmaq_f32`) with 1-token and 4-token weight-reusing tiled prefill across `F32`, `Q4_0`, `Q5_0`, `Q8_0`, `Q4_K`, `Q5_K`, and `Q6_K`, verified in CI on `macos-latest` (arm64). Set `KEYO_SIMD=scalar` to force the scalar path. (Real-model tok/s numbers in `docs/VERIFIED_MODELS.md` were measured on Linux x86_64; Apple Silicon hardware throughput benchmarks are not yet recorded.)
- **Windows x64 (MSVC AVX2 + FMA):** Builds with Visual Studio Build Tools (`cl.exe`, auto-discovered via `vswhere.exe`) using native `CreateFileMappingW`/`MapViewOfFile` weight streaming, runtime `__cpuid`/`_xgetbv` AVX2+FMA dispatch, and `/fp:precise` for exact scalar Safetensors parity, verified in CI on `windows-latest`.

On Linux, macOS, or Windows (with a C++ compiler / Visual Studio Build Tools), run:

```bash
npm run build:native
KEYO_CPU_KERNEL=native node bin/keyo.mjs inspect /path/to/model.gguf
KEYO_CPU_KERNEL=native node bin/keyo.mjs chat /path/to/model.gguf --prompt "Hello"
node bin/gguf-inspect.mjs /path/to/model.gguf --bandwidth 60
node bin/benchmark.mjs /path/to/model.gguf --kernel native --parity
```

The selected kernel, SIMD mode, FMA flag, and thread count are returned in model metadata. Missing or incompatible native builds fail explicitly; there is no automatic fallback when native mode is requested. Compiled native binaries are excluded from source releases.

## Roadmap & current architecture status

See `docs/ROADMAP.md` for the full phased plan and `docs/VERIFIED_MODELS.md` for measured hardware runs.

**Implemented architectures in engine code:**
- **Real-model verified:** Qwen2 / Qwen2.5 (GGUF `Q4_K_M`, `Q8_0`, and Safetensors) and SmolLM2 / Llama (Safetensors).
- **Synthetic/unit-tested in engine code:** GPT-Neo (`gelu_new`), Llama 1/2/3 (interleaved RoPE, BPE & SentencePiece), Qwen3 Dense (per-head QK-Norm, custom `head_dim`), Qwen3 / Qwen2 MoE (sparse top-k router, 3D stacked expert slicing, shared experts), Mistral / Phi3 / Gemma / Gemma2 (sliding-window attention, YaRN scaled RoPE, GeGLU, RMSNorm offset, logit soft-capping).

**Still unfinished / not yet certified:**
- Real 7B / 14B / 30B MoE checkpoint runs on 32–64 GB RAM hosts (synthetic MoE GGUF parity is tested; real 30B execution is pending).
- ARM NEON native kernels and Windows native C++ builds.
- Physical GPU hardware benchmarks (WebGPU WGSL shaders in `src/gpu-backend.mjs` and hybrid layer offload planning in `src/layer-offload.mjs` are unit-tested on CPU only).
- Side-by-side external `llama-bench` runs on the same host.
- Code-signed Windows/macOS installers and phone-execution certification.
- Experimental 1-bit/ternary GGUF quant types (`IQ1_*`, `TQ*`), multimodal input, and training fail explicitly.

Default context cap is 512 tokens (configurable via `maxContext` / `max_context_override`), and maximum output per request is 128 tokens. Architecture implementation is not certification of every model in that family.

The CLI `chat --prompt` command is text continuation. Instruction chat is supported when a GGUF chat template or a Qwen ChatML / Llama-3 control-token template is present. Base models return an explicit error for chat requests.

Obtain models from their owners, check their licences and verify file digests.
No pickle, remote repository code, automatic model download or cloud fallback
is used. Open weights do not necessarily carry a permissive redistribution licence.

## Local API

For servers, Docker, `Keyofile` forks, context presets and Ollama-style routes, see [docs/VPS.md](docs/VPS.md).

The server binds **only to 127.0.0.1** unless you pass `--host`. Every endpoint requires a Bearer token.
By default the CLI creates `~/.keyo-studio/api-token`, with private Unix file
permissions. Windows users must also secure this directory through Windows ACLs.
Alternatively supply `KEYO_API_TOKEN` through your machine's secret environment.
The runner never prints the token. Do not put credentials in committed files.

```sh
export KEYO_API_TOKEN="$(cat "$HOME/.keyo-studio/api-token")"
curl http://127.0.0.1:4317/v1/completions \
  -H "Authorization: Bearer $KEYO_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"Once upon a time","max_tokens":32,"temperature":0}'
```

Endpoints:
- `GET /health`: authenticated model/worker readiness, active/queued request counts.
- `GET /v1/models`: the one loaded local model.
- `POST /v1/completions`: bounded string prompt.
- `POST /v1/chat/completions`: supported instruction templates, with optional `tools` and `<tool_call>` response parsing (`finish_reason: "tool_calls"`).
- `POST /v1/embeddings`: mean-pooled last-hidden-state embeddings for the loaded model.

Fields: `model`, `prompt` OR `messages`, `max_tokens` (1–128), `temperature`, `top_k`, `top_p`, `seed`, `stream`, `tools` (chat). Unknown options are rejected rather than silently ignored. Use `stream:true` for SSE, ending with `[DONE]`. Stream errors are explicit error events, not successful generated answers. This is a documented subset, **not complete OpenAI API compatibility**.

One generation runs at a time inside a dedicated worker thread; concurrent requests are held in a bounded FIFO queue and return **HTTP 503 (`QUEUE_FULL`)** when the queue is full. Disconnects cancel computation through shared memory; each request has a 60-second computation deadline for resident weights, or a five-minute deadline for disk-backed weights. No browser CORS access is enabled in the alpha.

## Development and releases

```sh
npm test
npm pack --ignore-scripts
```

The runtime has **no Python dependency** (Node.js 20+ only). Optional numerical-reference test scripts (`test/public-reference.py`) use Python locally when regenerating or cross-checking reference fixtures. Unit tests use small, explicitly synthetic checkpoints plus `test/fixtures/gguf-ref/ref.gguf` to verify quantized math, SIMD-vs-scalar parity, tokenization, worker execution, and security; real-model runs are documented in `docs/VERIFIED_MODELS.md`.

Linux x86_64 is the first validation target. A source/npm download is **not** a Windows/macOS executable installer. Code-signed installers, physical GPU benchmarks, and 30B+ real-host certification remain future work.

Local generation makes no outbound requests and collects no telemetry. Sharing a
model download count is off by default (desktop checkbox, or `KEYO_SHARE_COUNTS=1`
for the CLI). It sends the catalogue model ID, channel and operating system, plus
your country only if you also set `KEYO_SHARE_COUNTRY=1`. Never paths, filenames
or prompts.
No paid subscriptions, inference endpoints or publishing jobs are started by
this package. “First in Africa” and market-rank claims have not been verified.

MIT applies only to this package's code. Model licences and the existing
Afro AI platform are separate. See `LICENSE` and `SECURITY.md`.
