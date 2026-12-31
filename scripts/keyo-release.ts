import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile, cp, lstat, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { KEYO_GIT_EXTRAS, KEYO_UPLOAD_FILENAME, KEYO_SPACE_UPLOAD_FILENAME, sourceZip } from "./keyo-upload-zip";
import { KEYO_PUBLIC_LINKS, prepareReleaseAssets } from "./keyo-release-assets";
import { prepareMobileSource, mobileSourcePermitted } from "./keyo-mobile-source.mjs";

const exec = promisify(execFile);
import { KEYO_VERSION } from "../packages/keyo-studio/src/version.mjs";
export { KEYO_VERSION };
export const KEYO_FILENAME = `afro-ai-keyo-studio-${KEYO_VERSION}.tgz`;

export async function buildKeyoRelease(root = process.cwd()) {
  const directory = path.join(root, "dist", "keyo-studio");
  await mkdir(directory, { recursive: true });
  await prepareMobileSource();
  const { stdout } = await exec("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", directory], {
    cwd: path.join(root, "packages", "keyo-studio"), timeout: 30000, maxBuffer: 1024 * 1024
  });
  const [result] = JSON.parse(stdout);
  if (result.filename !== KEYO_FILENAME || result.version !== KEYO_VERSION) throw new Error("KEYO package version does not match the release contract.");
  const files: string[] = result.files.map((file: {path: string}) => file.path);
  const permitted = (file: string) =>
    ["package.json", "README.md", "CONTRIBUTING.md", "LICENSE", "SECURITY.md", "bin/keyo.mjs", "bin/validate.mjs", "bin/gguf-inspect.mjs", "bin/benchmark.mjs", "docs/ROADMAP.md", "docs/VERIFIED_MODELS.md", "docs/VPS.md", "deploy/install.sh", "deploy/Dockerfile", "deploy/compose.yaml", "deploy/Keyofile.example"].includes(file) ||
    /^src\/[a-z0-9-]+\.mjs$/.test(file) || ["src/version.d.mts","src/portable-shell.d.mts"].includes(file) ||
    ["native/kernels.cc", "native/build.mjs"].includes(file) ||
    /^test\/[a-z0-9-]+(?:\.test)?\.(?:mjs|py)$/.test(file) ||
    /^test\/fixtures\/gguf-ref\/[a-z0-9._-]+$/.test(file) ||
    file === "test/requirements.txt" || mobileSourcePermitted(file) ||
    /^desktop\/[a-z-]+\.(?:mjs|cjs|md|png|ico|icns)$/.test(file) ||
    /^desktop\/renderer\/[a-z-]+\.(?:html|css|mjs|svg|png)$/.test(file) ||
    /^desktop\/renderer\/locales\/[a-z-]+\.mjs$/.test(file) ||
    /^desktop\/installers\/[a-z-]+\.(?:mjs|nsi)$/.test(file);
  if (!files.every(permitted) || !files.includes("src/engine.mjs")) throw new Error("Unexpected files in KEYO distribution; refusing publication.");
  const bytes = await readFile(path.join(directory, KEYO_FILENAME));
  const uploadFiles = await Promise.all(files.map(async name => {
    const file = path.join(root, "packages", "keyo-studio", name);
    if (!(await lstat(file)).isFile()) throw new Error("Non-regular source file refused.");
    return { name, data: await readFile(file) };
  }));
  for (const [name, content] of Object.entries(KEYO_GIT_EXTRAS)) uploadFiles.push({ name, data: Buffer.from(content) });
  const zip = sourceZip(uploadFiles);
  await writeFile(path.join(directory, KEYO_UPLOAD_FILENAME), zip);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const spaceFiles: {name:string;data:Buffer}[]=[];
  async function collectPortable(folder:string,prefix=""):Promise<void> {
    for(const entry of await readdir(folder,{withFileTypes:true})) {
      if(entry.isSymbolicLink())throw new Error("Symlink refused in portable release.");
      if(entry.isDirectory())await collectPortable(path.join(folder,entry.name),prefix+entry.name+"/");
      else if(/^(?:index\.html|sw\.js|manifest\.webmanifest|favicon\.png|apple-touch-icon\.png|icon-192\.png|logo\.png|robots\.txt|assets\/[a-zA-Z0-9_.-]+\.(?:js|css|svg))$/.test(prefix+entry.name))
        spaceFiles.push({name:prefix+entry.name,data:await readFile(path.join(folder,entry.name))});
      else throw new Error("Unexpected portable release asset.");
    }
  }
  await collectPortable(path.join(root,"artifacts/keyo-mobile/dist/public"));
  spaceFiles.push({ name: KEYO_FILENAME, data: bytes });
  spaceFiles.push({ name: "LICENSE", data: await readFile(path.join(root, "packages", "keyo-studio", "LICENSE")) });
  spaceFiles.push({ name: "README.md", data: Buffer.from(`---
title: KEYO Studio
sdk: static
app_file: index.html
license: mit
colorFrom: green
colorTo: yellow
short_description: KEYO-owned portable CPU engine and Android development alpha
---

# KEYO Studio — KEYO Technologies, Uganda

Open-source local LLM/SLM runner with our own CPU engine.
This Space runs KEYO's **portable CPU alpha** after explicit model download/import.
Models and chats stay locally in OPFS and IndexedDB. No paid cloud inference.
Requires a modern secure browser with OPFS, Web Locks and sufficient storage.
The two pinned Qwen2.5 0.5B and SmolLM2 135M variants have numerical evidence;
this is not certification of other models or phone performance.
Android debug APKs are development builds, not Play Store certified.
Desktop archives are unsigned developer builds attached to the GitHub release.

[Download the developer-alpha source](./${KEYO_FILENAME})

SHA-256: \`${sha256}\`

CLI: Node >=20. Desktop development: Node >=22.12 and Electron.
Current limits: one checkpoint up to 4 GiB, bounded-memory disk-backed CPU loading
above 256 MiB, 512 context tokens and 128 output tokens. Experimental indexed
shards allow 32 GiB total (8 GiB per shard); an optional KEYO-owned native CPU
source kernel is available. No GPU, GGUF or certified 7B/14B execution.
Larger models, GPU inference and signed Windows/macOS installers are unfinished.
No model weights, credentials, paid API or telemetry are included.

GitHub: ${KEYO_PUBLIC_LINKS.github}
Developer prerelease: ${KEYO_PUBLIC_LINKS.githubRelease}
The archive above contains the complete developer-alpha package.
MIT covers our code only, not third-party
model weights. Listing on Hugging Face does not automatically generate payments.
`) });
  const spaceZip = sourceZip(spaceFiles);
  await writeFile(path.join(directory, KEYO_SPACE_UPLOAD_FILENAME), spaceZip);
  const releaseAssets = await prepareReleaseAssets(directory, KEYO_FILENAME, bytes, zip);
  const manifest = {
    name: "KEYO Studio LLM/SLM Runner",
    version: KEYO_VERSION,
    stage: "developer-alpha",
    publicLinks: KEYO_PUBLIC_LINKS,
    releaseAssets,
    license: "MIT (this package's code only)",
    runtime: "Node.js >=20",
    desktopDevelopmentRuntime: "Node.js >=22.12 + Electron; dependencies are not bundled in this source archive",
    desktopInterfacePreview: "/keyo-studio/workspace/",
    engine: "Independent JavaScript CPU transformer implementation",
    dependencyCount: 0,
    dependencyScope: "CLI/inference core. Portable UI dependencies are listed separately in mobile/package.json.",
    portable: {
      version:KEYO_VERSION,url:"/keyo-studio/portable/",backend:"KEYO JavaScript CPU worker",
      formats:["F32","F16","BF16"],contextTokens:512,maxOutputTokens:128,
      webGpu:false,wasm:false,integerQuantization:false,physicalAndroidDeviceCertified:false,
      androidDebugApk:null,
    },
    downloadUrl: `/downloads/keyo-studio/${KEYO_FILENAME}`,
    sha256,
    bytes: bytes.length,
    files,
    manualUpload: {
      filename: KEYO_UPLOAD_FILENAME,
      downloadUrl: `/downloads/keyo-studio/${KEYO_UPLOAD_FILENAME}`,
      bytes: zip.length,
      sha256: createHash("sha256").update(zip).digest("hex"),
      files: uploadFiles.map(file => file.name),
    },
    huggingFaceUpload: {
      filename: KEYO_SPACE_UPLOAD_FILENAME,
      downloadUrl: `/downloads/keyo-studio/${KEYO_SPACE_UPLOAD_FILENAME}`,
      bytes: spaceZip.length,
      sha256: createHash("sha256").update(spaceZip).digest("hex"),
      files: spaceFiles.map(file => file.name),
    },
    implementedArchitectures: ["gpt_neo", "qwen2", "llama"],
    pretrainedSmokeCheckedArchitectures: ["llama"],
    existingAfroModelCertified: false,
    limits: { checkpointMiB: 4096, residentCheckpointMiB: 256,
      shardedCheckpointMiB: 32768, shardMiB: 8192, maximumShards: 128,
      diskScratchKiB: 256, residentVectorsMiB: 8, contextTokens: 512, outputTokens: 128,
      diskGenerationTimeoutSeconds: 300 },
    modelWeightsIncluded: false,
    requiresPaidApi: false,
    telemetry: false,
    validatedReleaseTarget: "Linux Node CLI and desktop source; not a signed cross-platform installer",
    notIncluded: ["GPU inference", "GGUF", "integer quantization", "certified 7B/14B execution", "signed Windows/macOS installers", "training", "automatic model downloads", "cloud billing"],
    documentation: "/keyo-studio",
  };
  await writeFile(path.join(directory, "release.json"), JSON.stringify(manifest, null, 2));
  await cp(path.join(root,"packages/keyo-studio/desktop/renderer"),path.join(directory,"workspace"),{recursive:true});
  // Frontend-only portable app is built separately; do not replace desktop files.
  await cp(path.join(root,"artifacts/keyo-mobile/dist/public"),path.join(directory,"portable"),{recursive:true});
  return manifest;
}
