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
- **Vectorized AVX2+FMA native C++ quantized kernels & 4-token tiled prefill (native/kernels.cc):** pure AVX2+FMA register-level kernels for Q6_K (unsigned-bsums trick), Q4_K, Q5_K, Q5_0, Q4_0, Q8_0, and F32, 4-token weight-reusing prefill tiles, hybrid spin-then-sleep thread pool wakeup, and KEYO_SIMD=scalar runtime toggle.
- **Measured real-model speed & parity (docs/VERIFIED_MODELS.md):** on Intel Xeon Platinum 8581C (linux/x64, AVX2+FMA, 4 threads), Qwen2.5-0.5B-Instruct Q4_K_M prefill increased from 10.05 to 37.0–52.96 tok/s (~4x faster TTFT) and decode from 4.62 to 8.98–11.67 tok/s (~2x faster), with Top-1 match, 5/5 Top-5 overlap, and 0.1216 RMSE across all 151,936 vocab logits vs the Phase 0 JS reference. Q8_0 matches 5/5 Top-5 at 0.1124 RMSE and 10.65 decode tok/s.
- **Benchmark & parity CLI (bin/benchmark.mjs --parity):** reports Top-1 match, Top-5 overlap, RMSE, max absolute logit diff, FMA status, prefill/decode tok/s, and RSS.
- **End-to-end GGUF v2/v3 engine & expanded architectures:** Qwen2/2.5, Qwen3 Dense & MoE, Llama 1/2/3, Mistral, Phi3, Gemma/Gemma2, OCP MXFP4 dequantizer, 8-bit KV cache, OpenAI-compatible server, and WebGPU/offload scaffolding.
- **Verification & docs:** 73 passing tests (including test/native-simd.test.mjs SIMD-vs-scalar and tiled batch parity across all 6 quant types; 0 failed), updated README.md, docs/ROADMAP.md, and docs/VERIFIED_MODELS.md.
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
