// Package the official Electron runtime for Windows x64 (native on Windows or cross-built on Linux).
// The resulting portable archive is unsigned.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildWindowsInstaller, signWindows } from './installers/windows.mjs';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const electronRoot = path.dirname(require.resolve('electron/package.json'));
const electron = require('electron/package.json');
const checksums = require('electron/checksums.json');
const output = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'keyo-desktop-releases'));
await fs.mkdir(output, { recursive: true });
const name = `KEYO-Studio-${pkg.version}-win32-x64`;
const directory = path.join(output, name);
await fs.mkdir(directory);

const archiveName = `electron-v${electron.version}-win32-x64.zip`;
const expected = checksums[archiveName] ?? null;

if (process.platform === 'win32' && process.arch === 'x64') {
  try {
    await fs.stat(path.join(electronRoot, 'dist', 'electron.exe'));
    await fs.cp(path.join(electronRoot, 'dist'), directory, { recursive: true });
  } catch {
    if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw new Error('Missing pinned official Electron checksum.');
    const runtime = path.join(directory, archiveName);
    const h = await fs.open(runtime, 'wx', 0o600);
    try {
      const r = await fetch(`https://github.com/electron/electron/releases/download/v${electron.version}/${archiveName}`);
      if (!r.ok || !r.body) throw new Error(`Official runtime download failed: HTTP ${r.status}`);
      let bytes = 0;
      const hash = createHash('sha256');
      for await (const chunk of r.body) {
        bytes += chunk.length;
        if (bytes > 300 * 1024 ** 2) throw new Error('Runtime exceeds package size budget.');
        hash.update(chunk);
        let offset = 0;
        while (offset < chunk.length) {
          const result = await h.write(chunk, offset, chunk.length - offset);
          if (!result.bytesWritten) throw new Error('Runtime write stalled.');
          offset += result.bytesWritten;
        }
      }
      if (hash.digest('hex') !== expected) throw new Error('Official runtime checksum mismatch.');
    } finally {
      await h.close();
    }
    const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await run(winTar, ['-xf', runtime, '-C', directory], { timeout: 180000 });
    await fs.unlink(runtime);
  }
} else {
  if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw new Error('Missing pinned official Electron checksum.');
  const runtime = path.join(directory, archiveName);
  const h = await fs.open(runtime, 'wx', 0o600);
  try {
    const r = await fetch(`https://github.com/electron/electron/releases/download/v${electron.version}/${archiveName}`);
    if (!r.ok || !r.body) throw new Error(`Official runtime download failed: HTTP ${r.status}`);
    let bytes = 0;
    const hash = createHash('sha256');
    for await (const chunk of r.body) {
      bytes += chunk.length;
      if (bytes > 300 * 1024 ** 2) throw new Error('Runtime exceeds package size budget.');
      hash.update(chunk);
      let offset = 0;
      while (offset < chunk.length) {
        const result = await h.write(chunk, offset, chunk.length - offset);
        if (!result.bytesWritten) throw new Error('Runtime write stalled.');
        offset += result.bytesWritten;
      }
    }
    if (hash.digest('hex') !== expected) throw new Error('Official runtime checksum mismatch.');
  } finally {
    await h.close();
  }
  const listing = (await run('unzip', ['-Z1', runtime], { maxBuffer: 2 * 1024 ** 2 })).stdout.trim().split('\n');
  if (listing.some(p => p.startsWith('/') || p.includes('\\') || p.split('/').includes('..') || p.includes(':'))) {
    throw new Error('Unsafe runtime archive paths.');
  }
  await run('unzip', ['-q', runtime, '-d', directory], { timeout: 120000 });
  await fs.unlink(runtime);
}

await fs.rm(path.join(directory, 'resources/default_app.asar'), { force: true });
await fs.rename(path.join(directory, 'electron.exe'), path.join(directory, 'KEYO Studio.exe'));
// Put the KEYO logo on the .exe itself (Explorer, taskbar and shortcuts).
{
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import('resedit');
  const exePath = path.join(directory, 'KEYO Studio.exe');
  const exe = NtExecutable.from(await fs.readFile(exePath), { ignoreCert: true });
  const resources = NtExecutableResource.from(exe);
  const icons = Data.IconFile.from(await fs.readFile(path.join(root, 'desktop/icon.ico'))).icons.map(item => item.data);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  if (!groups.length) throw new Error('Runtime has no icon to replace.');
  for (const group of groups) Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons);
  resources.outputResource(exe);
  await fs.writeFile(exePath, Buffer.from(exe.generate()));
}
const destination = path.join(directory, 'resources/app');
await fs.mkdir(destination, { recursive: true });
const buildOnly = path.join(root, 'desktop', 'installers');
for (const dir of ['src', 'desktop', 'bin']) {
  await fs.cp(path.join(root, dir), path.join(destination, dir), { recursive: true, filter: source => source !== buildOnly });
}
await fs.mkdir(path.join(destination, 'native'), { recursive: true });
for (const file of ['kernels.cc', 'build.mjs']) {
  await fs.copyFile(path.join(root, 'native', file), path.join(destination, 'native', file));
}
let hasNative = false;
if (process.platform === 'win32') {
  const nativeAddon = path.join(root, 'native/generated/keyo-kernels.node');
  try {
    await fs.stat(nativeAddon);
    await fs.mkdir(path.join(destination, 'native/generated'), { recursive: true });
    await fs.copyFile(nativeAddon, path.join(destination, 'native/generated/keyo-kernels.node'));
    hasNative = true;
  } catch {}
}
for (const file of ['package.json', 'LICENSE', 'README.md', 'CONTRIBUTING.md', 'SECURITY.md']) {
  await fs.copyFile(path.join(root, file), path.join(destination, file));
}
await fs.writeFile(
  path.join(directory, 'READ-ME-FIRST.txt'),
  `KEYO Studio ${pkg.version} unsigned developer portable build.\r\n` +
  'Extract the entire ZIP before opening KEYO Studio.exe. Do not run it inside the ZIP.\r\n' +
  'No Node installation or cloud AI key is needed. Use Choose GGUF for a single .gguf file, Choose folder for Safetensors, or Model library to download a public model.\r\n' +
  'Models use Internet bandwidth; prompts remain local. CPU generation can be slow.\r\n' +
  'Do not disable your security software to run this package. Check the release checksum and source first.\r\n',
);
// Signs only when a certificate is configured, before anything is archived.
const signed = await signWindows(path.join(directory, 'KEYO Studio.exe'));
const filename = `${name}.zip`;
const archivePath = path.join(output, filename);
if (process.platform === 'win32') {
  const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  await run(winTar, ['-a', '-cf', archivePath, '-C', output, name], { timeout: 300000 });
} else {
  await run('zip', ['-q', '-r', archivePath, name], { cwd: output, timeout: 180000 });
}
const hash = createHash('sha256');
for await (const chunk of createReadStream(archivePath)) hash.update(chunk);
const release = {
  version: pkg.version,
  platform: 'win32',
  architecture: 'x64',
  filename,
  bytes: (await fs.stat(archivePath)).size,
  sha256: hash.digest('hex'),
  electronVersion: electron.version,
  officialRuntimeSha256: expected,
  signed,
  executionVerified: false,
  modelsIncluded: false,
  engine: 'keyo-cpu',
  cpuKernel: hasNative ? 'native' : 'javascript',
  status: process.platform === 'win32'
    ? 'unsigned native Windows build; GUI execution unverified'
    : 'unsigned cross-built Windows archive; execution unverified',
  extractBeforeRunning: true,
};
await fs.writeFile(path.join(output, 'windows-release.json'), JSON.stringify(release, null, 2), { flag: 'wx' });
console.log(JSON.stringify(release, null, 2));
await buildWindowsInstaller({ directory, output, version: pkg.version, signed });
