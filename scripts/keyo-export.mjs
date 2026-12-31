import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { prepareMobileSource, mobileSourcePermitted } from './keyo-mobile-source.mjs';
import { KEYO_DESKTOP_VERSION } from '../packages/keyo-studio/src/version.mjs';

await prepareMobileSource();
const source=fileURLToPath(new URL('../packages/keyo-studio/',import.meta.url));
const pkg=JSON.parse(await fs.readFile(path.join(source,'package.json'),'utf8'));
const output=path.resolve(process.argv[2] || `generated-artifacts/keyo-publication/${pkg.version}`);
await fs.mkdir(output,{recursive:true});
const github=path.join(output,'github'), hf=path.join(output,'huggingface');
// Refuse to overwrite a previous export or an existing Git working tree.
await fs.mkdir(github); await fs.mkdir(hf);
const permitted=file => ['package.json','README.md','CONTRIBUTING.md','LICENSE','SECURITY.md','bin/keyo.mjs','bin/validate.mjs','bin/gguf-inspect.mjs','bin/benchmark.mjs','docs/ROADMAP.md','docs/VERIFIED_MODELS.md','docs/VPS.md','deploy/install.sh','deploy/Dockerfile','deploy/compose.yaml','deploy/Keyofile.example'].includes(file) ||
  /^src\/[a-z0-9-]+\.mjs$/.test(file) || ['src/version.d.mts','src/portable-shell.d.mts'].includes(file) ||
  ['native/kernels.cc','native/build.mjs'].includes(file) ||
  /^test\/[a-z0-9-]+(?:\.test)?\.(?:mjs|py)$/.test(file) ||
  /^test\/fixtures\/gguf-ref\/[a-z0-9._-]+$/.test(file) ||
  file==='test/requirements.txt' || mobileSourcePermitted(file) ||
  /^desktop\/[a-z-]+\.(?:mjs|cjs|md|png|ico|icns)$/.test(file) ||
  /^desktop\/renderer\/[a-z-]+\.(?:html|css|mjs|svg|png)$/.test(file) ||
  /^desktop\/renderer\/locales\/[a-z-]+\.mjs$/.test(file) ||
  /^desktop\/installers\/[a-z-]+\.(?:mjs|nsi)$/.test(file);
async function walk(directory,prefix='') {
  const files=[];
  for (const entry of await fs.readdir(directory,{withFileTypes:true})) {
    const relative=prefix+entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Symlink refused: ${relative}`);
    if (entry.isDirectory()) {
      if (!relative.startsWith('mobile')&&!['src','bin','docs','deploy','test','test/fixtures','test/fixtures/gguf-ref','native','desktop','desktop/renderer','desktop/renderer/locales','desktop/installers'].includes(relative)) continue;
      files.push(...await walk(path.join(directory,entry.name),relative+'/'));
    } else if (entry.isFile() && permitted(relative)) files.push(relative);
  }
  return files;
}
const files=await walk(source);
for (const required of ['src/engine.mjs','native/kernels.cc','native/build.mjs','bin/validate.mjs','desktop/renderer/preferences.mjs','desktop/renderer/locales/catalogs.mjs','desktop/renderer/locales/en.mjs','desktop/renderer/locales/ar.mjs'])
  if (!files.includes(required)) throw new Error(`Required engine source missing from export: ${required}`);
for (const file of files) {
  const target=path.join(github,file);
  await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.copyFile(path.join(source,file),target);
}
await fs.writeFile(path.join(github,'.gitignore'),`node_modules/\nnative/generated/\ndist/\nmodels/\nweights/\n*.safetensors\n*.gguf\n!test/fixtures/**/*.gguf\n*.bin\n*.tgz\n*.tar.gz\n.env*\n**/api-token\n`);
await fs.mkdir(path.join(github,'.github/workflows'),{recursive:true});
await fs.writeFile(path.join(github,'.github/workflows/tests.yml'),`name: Runner checks
on: [push, pull_request]
permissions:
  contents: read
jobs:
  checks:
    strategy:
      matrix:
        node: [22, 24]
        os: [ubuntu-latest, windows-latest, macos-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
      - name: Run portable JS tests
        run: npm test
      - name: Build native CPU kernel (AVX2+FMA / ARM NEON / Windows MSVC)
        run: npm run build:native
      - name: Run full test suite with native SIMD parity
        run: npm test
`);
// No install is needed for the engine/store/worker tests; they have zero dependencies.
const run=promisify(execFile);
const {stdout}=await run('npm',['pack','--ignore-scripts','--json','--pack-destination',hf],{cwd:github,timeout:30000,maxBuffer:1024*1024});
const [pack]=JSON.parse(stdout);
if (!pack.files.every(file => permitted(file.path))) throw new Error('Unexpected file in the publication archive.');
const archive=await fs.readFile(path.join(hf,pack.filename));
const sha256=createHash('sha256').update(archive).digest('hex');
for (const file of files.filter(file => file.startsWith('desktop/renderer/'))) {
  const relative = file.slice('desktop/renderer/'.length);
  const target = path.join(hf, relative);
  await fs.mkdir(path.dirname(target), {recursive:true});
  await fs.copyFile(path.join(source,file),target);
}
// Replace the old interface-only preview with the verified portable build.
await fs.cp(fileURLToPath(new URL('../artifacts/keyo-mobile/dist/public/',import.meta.url)),hf,{recursive:true});
const html=await fs.readFile(path.join(hf,'index.html'),'utf8');
await fs.writeFile(path.join(hf,'index.html'),html.replace('</body>',`<footer class="notice"><a href="https://github.com/kayondoabass-svg/keyo-studio/releases/download/v${pkg.version}/KEYO-Studio-${pkg.version}-win32-x64-setup.exe">Windows installer — 116 MB</a> · <a href="https://github.com/kayondoabass-svg/keyo-studio/releases/download/v${pkg.version}/KEYO-Studio-${pkg.version}-linux-x64.AppImage">Linux x64 — 116 MB</a> · <a href="https://github.com/kayondoabass-svg/keyo-studio/releases/download/v${pkg.version}/KEYO-Studio-${pkg.version}-darwin-arm64.dmg">Mac Apple Silicon — 142 MB</a> · <a href="https://github.com/kayondoabass-svg/keyo-studio/releases/download/v${pkg.version}/KEYO-Studio-${pkg.version}-darwin-x64.dmg">Mac Intel — 150 MB</a> · <a href="https://github.com/kayondoabass-svg/keyo-studio/blob/main/desktop/install-guide.md">Install guide</a><p>Unsigned developer builds. Mac builds are not notarized. iOS has no app yet. Models download separately (about 1 GB). This browser workspace is an interface preview, not local inference. Do not disable security protections.</p><a href="./${pack.filename}" download>Developer source — not a desktop installer</a></footer>\n</body>`));
await fs.copyFile(path.join(source,'LICENSE'),path.join(hf,'LICENSE'));
// Desktop links refer to the existing, immutable desktop release, not new names.
await fs.writeFile(path.join(hf,'index.html'),(await fs.readFile(path.join(hf,'index.html'),'utf8'))
  .replaceAll(`KEYO-Studio-${pkg.version}-win32`, `KEYO-Studio-${KEYO_DESKTOP_VERSION}-win32`)
  .replaceAll(`KEYO-Studio-${pkg.version}-linux`, `KEYO-Studio-${KEYO_DESKTOP_VERSION}-linux`)
  .replaceAll(`KEYO-Studio-${pkg.version}-darwin`, `KEYO-Studio-${KEYO_DESKTOP_VERSION}-darwin`)
  .replaceAll(`/releases/download/v${pkg.version}/KEYO-Studio-${KEYO_DESKTOP_VERSION}`, `/releases/download/v${KEYO_DESKTOP_VERSION}/KEYO-Studio-${KEYO_DESKTOP_VERSION}`)
  .replace('This browser workspace is an interface preview, not local inference.','This portable alpha can run the pinned public models locally in a supported browser.'));
await fs.writeFile(path.join(hf,'README.md'),`---
title: KEYO Studio
sdk: static
app_file: index.html
license: mit
colorFrom: green
colorTo: yellow
short_description: Ugandan-built local AI runner — preview and source
---

# KEYO Studio — KEYO Technologies, Uganda

Open-source LLM/SLM runner with our own CPU engine (v${pkg.version}):
supports **GGUF** (Q4_0, Q5_0, Q8_0, Q4_K, Q5_K, Q6_K, F16, BF16, F32)
and Safetensors checkpoints, zero-copy mmap weight streaming, runtime-dispatched
**AVX2+FMA** native C++ CPU kernels with 4-token tiled prefill, 8-bit KV cache
quantization, and Qwen2/2.5, Qwen3 (Dense & MoE), Llama, Mistral, Phi3, and Gemma
architectures. See [VERIFIED_MODELS.md](https://github.com/kayondoabass-svg/keyo-studio/blob/main/docs/VERIFIED_MODELS.md)
for measured speed and full-vocabulary parity results.

This Space hosts the **portable CPU alpha**. After an explicit pinned model
download or import, KEYO's own worker engine generates locally with no cloud
inference. OPFS and Web Locks require a modern secure browser; open the Space
directly if embedded storage is restricted. Desktop apps (unsigned developer builds):
v${KEYO_DESKTOP_VERSION}.

Source archive: [${pack.filename}](./${pack.filename})

Public source: https://github.com/kayondoabass-svg/keyo-studio

Developer prerelease: https://github.com/kayondoabass-svg/keyo-studio/releases/tag/v${pkg.version}

Verified models & benchmarks: https://github.com/kayondoabass-svg/keyo-studio/blob/main/docs/VERIFIED_MODELS.md

SHA-256: \`${sha256}\`

CLI: Node >=20. Desktop development: Node >=22.12 and Electron.
Optional KEYO-owned native CPU source kernel (npm run build:native, AVX2+FMA
with KEYO_SIMD=scalar fallback). Physical GPU benchmarks, 30B+ real-host MoE
runs, and code-signed Windows/macOS installers remain unfinished.
No weights, credentials, paid API or billing integration are included.

The code licence does not license third-party weights. Model releases belong
in separate licensed model repositories. Listing this Space does not
automatically generate payments or establish any partnership with Hugging Face.
`);
await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify({version:pkg.version,githubFiles:files,sourceArchive:pack.filename,sha256,bytes:archive.length,
  includesPrivatePlatform:false,includesWeights:false,published:false},null,2));
console.log(JSON.stringify({github,huggingface:hf,version:pkg.version,sourceArchive:pack.filename,bytes:archive.length,sha256,published:false},null,2));
