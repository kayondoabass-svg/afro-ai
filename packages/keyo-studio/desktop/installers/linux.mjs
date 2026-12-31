// AppImage built with checksum-pinned official tools.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describeInstaller } from './common.mjs';

const run = promisify(execFile);
const TOOL = { url: 'https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage',
  sha256: 'ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0' };
const RUNTIME = { url: 'https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64',
  sha256: '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d' };

async function pinned({ url, sha256 }, file) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw new Error(`Packaging tool download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Packaging tool checksum mismatch.');
  await fs.writeFile(file, bytes, { mode: 0o755 });
  return file;
}

export async function buildAppImage({ directory, output, version }) {
  if (process.arch !== 'x64') { console.log('AppImage is built for x64 only: installer skipped.'); return; }
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'keyo-appimage-'));
  const image = path.join(output, `KEYO-Studio-${version}-linux-x64.AppImage`);
  try {
    const appDir = path.join(temporary, 'KEYO-Studio.AppDir');
    await fs.cp(directory, appDir, { recursive: true, verbatimSymlinks: true });
    await fs.copyFile(fileURLToPath(new URL('../icon.png', import.meta.url)), path.join(appDir, 'keyo-studio.png'));
    await fs.symlink('keyo-studio.png', path.join(appDir, '.DirIcon'));
    await fs.writeFile(path.join(appDir, 'keyo-studio.desktop'),
      '[Desktop Entry]\nType=Application\nName=KEYO Studio\nComment=Run small AI models on this computer\nExec=keyo-studio\nIcon=keyo-studio\nCategories=Development;\nTerminal=false\n');
    // The Chromium sandbox stays on. Never add --no-sandbox here.
    await fs.writeFile(path.join(appDir, 'AppRun'), '#!/bin/sh\nexec "$(dirname "$(readlink -f "$0")")/keyo-studio" "$@"\n', { mode: 0o755 });
    const tool = await pinned(TOOL, path.join(temporary, 'appimagetool'));
    const runtime = await pinned(RUNTIME, path.join(temporary, 'runtime'));
    await run(tool, ['--appimage-extract-and-run', '--no-appstream', '--runtime-file', runtime, appDir, image],
      { env: { ...process.env, ARCH: 'x86_64' }, maxBuffer: 16 * 1024 ** 2, timeout: 600000 });
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  await describeInstaller(output, 'linux', image, { version, platform: 'linux', architecture: 'x64', format: 'appimage', signed: false });
}
