import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { sourceZip } from "./keyo-upload-zip";
import { KEYO_VERSION } from "../packages/keyo-studio/src/version.mjs";

export const KEYO_PUBLIC_LINKS = {
  github: "https://github.com/kayondoabass-svg/keyo-studio",
  githubRelease: `https://github.com/kayondoabass-svg/keyo-studio/releases/tag/v${KEYO_VERSION}`,
  huggingFace: "https://huggingface.co/spaces/kayondoabass/KEYO-Studio",
} as const;
export const KEYO_RELEASE_BUNDLE = `KEYO-Studio-${KEYO_VERSION}-release-files.zip`;
export const KEYO_SOURCE_RELEASE = `KEYO-Studio-${KEYO_VERSION}-source.zip`;
export const KEYO_RELEASE_NOTES = `KEYO-Studio-${KEYO_VERSION}-release-notes.md`;
export const KEYO_CHECKSUMS = `KEYO-Studio-${KEYO_VERSION}-SHA256SUMS.txt`;
export const KEYO_RELEASE_ASSETS = [KEYO_SOURCE_RELEASE, KEYO_RELEASE_NOTES, KEYO_CHECKSUMS, KEYO_RELEASE_BUNDLE];

export const keyoReleaseNotes = `# KEYO Studio v${KEYO_VERSION}

**GGUF + Native Quantized CPU Engine & Portable Alpha · MIT code licence**

New in this version:
- **End-to-end GGUF v2/v3 engine (src/gguf.mjs, src/gguf-loader.mjs, src/gguf-tokenizer.mjs, src/chat-template.mjs):** loads GGUF checkpoints directly with BPE/SentencePiece tokenizers and safe Jinja chat templates. Verified on a real Qwen2.5-0.5B-Instruct Q4_K_M GGUF checkpoint (top-1 vocab parity across 151,936 tokens).
- **Native C++ AVX2 + mmap quantized kernels (native/kernels.cc):** direct quantized dot-product kernels for Q8_0, Q4_0, Q5_0, Q4_K, Q5_K, Q6_K, F32, F16, and BF16 with a persistent thread pool, batched prefill (forwardBatch), online streaming softmax, optional Q8_0 KV cache, and bin/benchmark.mjs / bin/gguf-inspect.mjs.
- **Expanded architecture support in engine code:** Qwen3 Dense (QK-Norm + custom head_dim), Qwen3/Qwen2 MoE (sparse top-k router + 3D stacked expert slicing), Mistral/Phi3/Gemma/Gemma2 (sliding-window attention, YaRN RoPE, GeGLU, RMSNorm weight offset, logit soft-capping), and OCP MXFP4 reference dequantizer (synthetic GGUF verified).
- **OpenAI-compatible server & GPU/offload scaffolding:** bounded FIFO request queue, /v1/embeddings, chat tools / <tool_call> parsing, WebGPU WGSL shaders (src/gpu-backend.mjs), and hybrid layer offload (src/layer-offload.mjs).
- **Verification & docs:** 72 passing tests (0 failed, 0 skipped), docs/ROADMAP.md, and docs/VERIFIED_MODELS.md.
- Existing desktop binary downloads remain v0.1.0-alpha.5, unchanged.

## Not yet verified on physical hardware
- Real 30B GGUF checkpoint execution (requires ~20 GB free RAM; synthetic MoE GGUF parity is tested, real 30B checkpoint run pending).
- Physical GPU benchmarks for the WebGPU backend (unit-tested on CPU with automatic CPU fallback).
- Signed Windows and macOS installers (require Apple Developer / Windows Authenticode certificates).
- Phone performance certification.

Ugandan-built by KEYO Technologies. An independent local LLM/SLM runner with our own CPU engine, not an Ollama, llama.cpp or vLLM wrapper.

## Download files
- afro-ai-keyo-studio-${KEYO_VERSION}.tgz: npm-installable source package.
- ${KEYO_SOURCE_RELEASE}: developer source, licence, tests, docs, native kernel source, and CI workflow.
- ${KEYO_CHECKSUMS}: SHA-256 checksums for these source files and these notes.

Install the CLI with:

    npm install -g ./afro-ai-keyo-studio-${KEYO_VERSION}.tgz
    keyo inspect /path/to/model
    node bin/gguf-inspect.mjs /path/to/model.gguf --bandwidth 60
    node bin/benchmark.mjs /path/to/model.gguf --kernel native

The code licence does not grant rights to third-party model weights.

## Public links
- GitHub: ${KEYO_PUBLIC_LINKS.github}
- Hugging Face: ${KEYO_PUBLIC_LINKS.huggingFace}
`;

export async function prepareReleaseAssets(directory: string, packageName: string, tgz: Buffer, zip: Buffer) {
  const files = [
    { name: packageName, data: tgz },
    { name: KEYO_SOURCE_RELEASE, data: zip },
    { name: KEYO_RELEASE_NOTES, data: Buffer.from(keyoReleaseNotes) },
  ];
  const checksum = files.map(file => `${createHash("sha256").update(file.data).digest("hex")}  ${file.name}`).join("\n") + "\n";
  files.push({ name: KEYO_CHECKSUMS, data: Buffer.from(checksum) });
  const bundle = sourceZip(files);
  for (const file of files) await writeFile(path.join(directory, file.name), file.data);
  await writeFile(path.join(directory, KEYO_RELEASE_BUNDLE), bundle);
  return [...files, { name: KEYO_RELEASE_BUNDLE, data: bundle }].map(file => ({
    filename: file.name, bytes: file.data.length,
    sha256: createHash("sha256").update(file.data).digest("hex"),
    downloadUrl: `/downloads/keyo-studio/${file.name}`,
  }));
}
