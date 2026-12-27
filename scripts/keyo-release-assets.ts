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

**New official logo · MIT code licence**

New in this version:
- **Official KEYO Studio logo:** the gold warthog appears in the desktop apps, the portable browser app and the Android project, including app icons and loading screens.
- The engine and model support are unchanged from 0.3.0-alpha.2 (GGUF and Safetensors, native AVX2+FMA CPU kernels). See docs/VERIFIED_MODELS.md for measured results.
- Desktop archives for Windows, Linux and macOS are built by GitHub Actions and attached to this release. They are unsigned developer builds.
- No Android APK is published with this release, and there is no iOS app.

## Not yet verified on physical hardware
- Desktop app windows and icons on real Windows, macOS and Linux computers.
- Real 30B GGUF checkpoint execution and physical GPU benchmarks.
- Phone performance certification.
- Signed Windows and macOS installers.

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
