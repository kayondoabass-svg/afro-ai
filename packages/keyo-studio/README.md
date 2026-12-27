# KEYO Studio 0.3.0-alpha.3 — Official logo

**0.3.0-alpha.3** adds the official KEYO Studio logo to app icons and loading screens. The engine is unchanged from 0.3.0-alpha.2.

## Engine notes from 0.3.0-alpha.2

**0.3.0-alpha.2** adds KEYO's own GGUF loader (`Q4_0`, `Q5_0`, `Q8_0`, `Q4_K`, `Q5_K`, `Q6_K`, `F16`, `BF16`, `F32`), zero-copy `mmap` weight streaming, runtime-dispatched **AVX2+FMA** quantized C++ CPU kernels (`native/kernels.cc`), 4-token weight-reusing tiled prefill, 8-bit KV cache quantization, and expanded architecture support (Qwen2/2.5, Qwen3 Dense & MoE, Llama 1/2/3, Mistral, Phi3, Gemma/Gemma2, and OCP MXFP4 dequantizer).

- **Verified real-model speed & parity (`docs/VERIFIED_MODELS.md`):** On Intel Xeon Platinum 8581C (linux/x64, AVX2+FMA, 4 threads), `Qwen2.5-0.5B-Instruct` `Q4_K_M` runs at **37.0–52.96 prefill tok/s** and **8.98–11.67 decode tok/s** (up from 10.05 prefill / 4.62 decode before AVX2+FMA tiling), with **Top-1 match**, **5/5 Top-5 overlap**, and **0.1216 RMSE** across all 151,936 vocab logits against the Phase 0 JavaScript reference. `Q8_0` matches **5/5 Top-5** at **0.1124 RMSE** and **10.65 decode tok/s**. These numbers apply to x86_64 AVX2+FMA Linux builds; ARM/Apple Silicon falls back to the scalar path and Windows native builds are not yet supported.
- **Build native CPU kernels:** `npm run build:native` (uses `-ffp-contract=off` globally for bit-exact Safetensors scalar parity, and `__attribute__((target("avx2,fma")))` for quantized GGUF kernels on x86_64; pass `KEYO_SIMD=scalar` to force the portable scalar path).
- **CLI inspection, benchmark & roadmap tools:** `node bin/gguf-inspect.mjs MODEL.gguf --bandwidth 60` (memory/bandwidth tok/s ceiling estimator), `node bin/benchmark.mjs MODEL.gguf --kernel native --parity`, `docs/VERIFIED_MODELS.md`, and `docs/ROADMAP.md`.
- **Portable browser & Android alpha (`mobile/`):** Includes KEYO's worker engine, offline app shell, OPFS storage, and Capacitor Android project (`cd mobile && npm install && npm run build`). Debug APK builds are not production-signed or phone-execution certified.
- **What remains unfinished:** Physical GPU hardware benchmarks (WebGPU shaders are implemented and unit-tested only), real 30B MoE weights on a 32–64 GB RAM host, side-by-side external `llama-bench` runs, and signed Windows/macOS installers. Model files are separate downloads, never bundled.
- **Desktop archives** are unsigned developer builds attached to each GitHub release. The Node CLI, HTTP runner, and Electron source remain supported.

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
An unsigned Linux portable package can be built with `npm run pack:linux`.
Windows/macOS installers and code signing have not yet been verified.

The hosted workspace is an **interface preview**, not browser inference:
browser-local conversation CRUD is real, but model selection/generation are
disabled. It does not read your device's model files or send prompts to our server.

**0.1.0-alpha.5 — developer CPU alpha, not a finished desktop application.**

The sidebar now includes System, Light and Dark appearance settings and all
15 supported languages. Automatic language selection uses local device/browser
settings without a location service; your explicit choice takes priority.
Preferences persist across launches, and Arabic uses a right-to-left layout.
Updating from an earlier release requires downloading this new desktop archive.

Public source: https://github.com/kayondoabass-svg/keyo-studio

Latest published release: https://github.com/kayondoabass-svg/keyo-studio/releases

Interface preview (not hosted inference): https://huggingface.co/spaces/kayondoabass/KEYO-Studio

An independent, open-source local inference engine associated with Afro AI.
Transformer computation, attention, KV cache, RoPE, normalization, sampling,
tokenization and model loading are implemented in this package.
No Ollama, llama.cpp, vLLM, ONNX or Transformers runtime is embedded or called.
There are no production dependencies beyond Node.js 20+.

## Platform status

| Platform | Distribution | Verification |
| --- | --- | --- |
| Windows x64 | Portable ZIP, about 158 MB | Unsigned; Windows execution unverified |
| Linux x64 desktop | tar.gz, about 123 MB | Packaged model-download/local-chat smoke passed; not every distribution |
| macOS Apple Silicon (arm64) / Intel (x64) | Separate developer-preview ZIPs | Finish ad-hoc signing on a Mac; GUI unverified; not Developer ID signed or notarized |
| iOS (iPhone/iPad) | No application yet | Desktop packages and the hosted preview are not iOS inference |

## Linux: download and first run

[Download the Linux x64 desktop archive](https://github.com/kayondoabass-svg/keyo-studio/releases/download/v0.1.0-alpha.5/KEYO-Studio-0.1.0-alpha.5-linux-x64.tar.gz).
This needs a graphical desktop, not a headless VPS. It is not an ARM Linux build.

```sh
cd ~/Downloads
tar -xzf KEYO-Studio-0.1.0-alpha.5-linux-x64.tar.gz
cd KEYO-Studio-0.1.0-alpha.5-linux-x64
./keyo-studio
```

Run as your normal user, not root. Keep all extracted files together. Select
Qwen2.5 0.5B Instruct in Model library, download with licence confirmation
(about 1 GB), wait for verification, load it and create a conversation.
Ask `2+2=? Reply with just the number.` After downloading/loading, generation
works offline without an account or AI API credits. If a library or sandbox
error appears, report the message and distribution/version; do not disable
the sandbox or use sudo to bypass it.

## macOS: Apple Silicon and Intel developer previews

Apple menu → About This Mac: Apple M-series = **arm64**, Intel = **x64**.

- [Apple Silicon preview ZIP](https://github.com/kayondoabass-svg/keyo-studio/releases/download/v0.1.0-alpha.5/KEYO-Studio-0.1.0-alpha.5-darwin-arm64.zip)
- [Intel preview ZIP](https://github.com/kayondoabass-svg/keyo-studio/releases/download/v0.1.0-alpha.5/KEYO-Studio-0.1.0-alpha.5-darwin-x64.zip)

Extract the entire ZIP. See READ-ME-FIRST.txt for its minimum runtime macOS.
Open Terminal, change into the extracted KEYO-Studio folder, then run:

```sh
bash finish-on-mac.command
```

This locally ad-hoc signs the changed application bundle. It does **not**
provide Apple Developer ID signing, notarization, or a Gatekeeper bypass.
After successful signing, open **KEYO Studio.app**. No separate Node.js
installation is needed. Follow the same Model library → Qwen2.5 0.5B →
Download model → Load downloaded model → new conversation steps.
The model downloads separately (about 1 GB); afterwards generation is local.

**Mac GUI execution is not certified.** If signing or opening is blocked,
report the exact message and processor/macOS version. Do not remove quarantine
or disable security protections. Native Mac builds can run
`npm run pack:macos -- /path/to/new-output arm64` (or `x64`) to apply and verify
ad-hoc signatures during packaging. Developer ID signing/notarization and
real-device model/GUI verification remain separate work.

The source archive for this release includes the Mac packager and all language
files. Previous releases and their published checksums remain unchanged.

## iOS: not available

iOS is for iPhone/iPad, not Mac computers. There is no KEYO iOS application.
The hosted browser preview does not run models on these devices. A separate
mobile app and device-tested owned engine are required.

## Windows: download and first run

1. Open [the alpha.5 release](https://github.com/kayondoabass-svg/keyo-studio/releases/tag/v0.1.0-alpha.5).
   Download **KEYO-Studio-0.1.0-alpha.5-win32-x64.zip** (about 158 MB).
   [Alternate Hugging Face download](https://huggingface.co/spaces/kayondoabass/KEYO-Studio/resolve/main/KEYO-Studio-0.1.0-alpha.5-win32-x64.zip?download=true).
   Source-code, source.tgz, github-upload and release-files bundles are **not**
   the runnable Windows app. Both app download hosts provide the same ZIP;
   neither guarantees a particular download speed.
2. Wait until downloading finishes. Right-click the ZIP in Downloads →
   **Extract All** → **Extract**. Open the extracted folder and double-click
   **KEYO Studio.exe**. Keep all files together; do not run inside the ZIP.
   This is a portable app with no installer wizard or separate Node.js requirement.
3. Expand **Model library**, select **Qwen2.5 0.5B Instruct**, and click
   **Download model**. Review the licence and bandwidth confirmation.
   Stay connected until download and verification finish. The model is a
   separate download of about **1 GB**, not included in the Windows ZIP.
4. Click **Load downloaded model**, wait for loaded status, and create a new
   conversation. Send **2+2=? Reply with just the number.** Expect **4**.
   CPU generation may be slow. Start with 0.5B; 7B/14B operation is not certified.
5. Once downloaded and loaded, disconnect Wi-Fi and try another short question.
   No AI API key, inference credits or account is needed for local operation.
   Close and reopen to check saved conversations; reload the downloaded model
   if necessary. Internet is needed for new downloads, not local generation.

**If something goes wrong:** no EXE usually means you downloaded a source bundle.
For a slow download, try your browser's pause/resume when supported. If changing
hosts, start a fresh file rather than combining partial files. For a Windows
warning, missing DLL or launch failure, report the exact message and Windows
version. This is an **unsigned developer build**, not Windows execution
certification. **Do not disable antivirus or other security protections.**
Verify the archive using the release's desktop SHA256SUMS file when needed.

## Developer CLI: install and run

Download the source package from the Afro AI `/keyo-studio` page:

```sh
npm install -g ./afro-ai-keyo-studio-0.1.0-alpha.5.tgz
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

### Download and run in the desktop app

Download the **Windows x64 portable ZIP** or **Linux x64 archive** from the
release's assets. Extract the **entire archive**, then open `KEYO Studio.exe`
(Windows) or `keyo-studio` (Linux). No separate Node installation is needed
in the desktop package. These are **unsigned developer packages**, not
certified production installers. Windows execution is not certified by the
Linux build host; do not disable security software to work around warnings.

1. Expand **Model library** and select **Qwen2.5 0.5B Instruct** for your first test.
2. Click **Download model**, review its Apache-2.0 licence and accept the download.
   This downloads approximately 0.93 GiB from Hugging Face. Internet/data charges
   may apply; there is no paid inference API.
3. Wait for checksum verification, then click **Load downloaded model**.
4. Create a conversation and send a short prompt. Instruction models use chat mode.
5. After download, generation is local and does not require Internet access.

The library pins an immutable upstream commit plus SHA-256 and exact size for
every file. Downloads can be cancelled and resumed; complete models are committed
only after validation. A free-space check runs before downloads. Managed deletion
requires confirmation, preserves conversations and refuses unrelated files.
The CLI's managed library lives in `~/.keyo-studio/models`; the desktop uses
its OS-specific private application-data folder. CLI and desktop stores are separate.
`keyo remove-model MODEL_ID --confirm` deletes only the matching managed model.

The Qwen2.5 7B entry is experimental and downloads approximately 14.2 GiB.
Do not interpret a successful download as broad quality, speed or Windows
certification. Actual 7B/14B/30B real-host certification and physical GPU benchmarks remain unfinished.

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
- Signed Windows/macOS installers and phone-execution certification.
- Experimental 1-bit/ternary GGUF quant types (`IQ1_*`, `TQ*`), multimodal input, and training fail explicitly.

Default context cap is 512 tokens (configurable via `maxContext` / `max_context_override`), and maximum output per request is 128 tokens. Architecture implementation is not certification of every model in that family.

The CLI `chat --prompt` command is text continuation. Instruction chat is supported when a GGUF chat template or a Qwen ChatML / Llama-3 control-token template is present. Base models return an explicit error for chat requests.

Obtain models from their owners, check their licences and verify file digests.
No pickle, remote repository code, automatic model download or cloud fallback
is used. Open weights do not necessarily carry a permissive redistribution licence.

## Local API

The server binds **only to 127.0.0.1**. Every endpoint requires a Bearer token.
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

Linux x86_64 is the first validation target. A source/npm download is **not** a Windows/macOS executable installer. Signed cross-platform installers, ARM NEON kernels, physical GPU benchmarks, and 30B+ real-host certification remain future work.

Local generation makes no outbound requests and collects no telemetry.
No paid subscriptions, inference endpoints or publishing jobs are started by
this package. “First in Africa” and market-rank claims have not been verified.

MIT applies only to this package's code. Model licences and the existing
Afro AI platform are separate. See `LICENSE` and `SECURITY.md`.
