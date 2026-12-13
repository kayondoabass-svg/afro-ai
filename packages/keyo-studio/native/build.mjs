import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(directory, 'generated');
mkdirSync(output, { recursive: true });
const temporary = path.join(output, `keyo-kernels-${process.pid}.node`);
const sourceFile = path.join(directory, 'kernels.cc');

async function ensureWindowsNodeDev(explicitInclude) {
  if (explicitInclude && existsSync(path.join(explicitInclude, 'node_api.h'))) {
    const candidateLib = path.join(path.dirname(explicitInclude), 'node.lib');
    if (existsSync(candidateLib)) return { includeDir: explicitInclude, nodeLib: candidateLib };
  }
  const cacheBase = path.join(os.homedir(), '.keyo-studio', 'node-headers', `${process.version}-${process.arch}`);
  const includeDir = path.join(cacheBase, `node-${process.version}`, 'include', 'node');
  const nodeLib = path.join(cacheBase, 'node.lib');
  if (!existsSync(path.join(includeDir, 'node_api.h')) || !existsSync(nodeLib)) {
    mkdirSync(cacheBase, { recursive: true });
    const baseUrl = `https://nodejs.org/dist/${process.version}`;
    if (!existsSync(path.join(includeDir, 'node_api.h'))) {
      const tgzPath = path.join(cacheBase, 'headers.tar.gz');
      const res = await fetch(`${baseUrl}/node-${process.version}-headers.tar.gz`);
      if (!res.ok) throw new Error(`Failed to download Node headers (${res.status}). Pass include dir explicitly.`);
      writeFileSync(tgzPath, Buffer.from(await res.arrayBuffer()));
      const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      const tar = spawnSync(existsSync(winTar) ? winTar : 'tar', ['-xzf', tgzPath, '-C', cacheBase], { stdio: 'inherit' });
      rmSync(tgzPath, { force: true });
      if (tar.error || tar.status !== 0) throw tar.error ?? new Error('Failed to extract Node headers tarball.');
    }
    if (!existsSync(nodeLib)) {
      const winArch = process.arch === 'arm64' ? 'win-arm64' : 'win-x64';
      const res = await fetch(`${baseUrl}/${winArch}/node.lib`);
      if (!res.ok) throw new Error(`Failed to download node.lib (${res.status}).`);
      writeFileSync(nodeLib, Buffer.from(await res.arrayBuffer()));
    }
  }
  return { includeDir, nodeLib };
}

function findWindowsVcvars() {
  const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (existsSync(vswhere)) {
    try {
      const installPath = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
      const vcvars = path.join(installPath, 'VC', 'Auxiliary', 'Build', process.arch === 'arm64' ? 'vcvarsarm64.bat' : 'vcvars64.bat');
      if (existsSync(vcvars)) return vcvars;
    } catch {}
  }
  return null;
}

if (process.platform === 'win32') {
  const { includeDir, nodeLib } = await ensureWindowsNodeDev(process.argv[2]);
  const clArgs = [
    '/nologo', '/std:c++17', '/O2', '/LD', '/EHsc', '/MD', '/fp:precise',
    '/DNAPI_VERSION=8', `/I${includeDir}`, sourceFile,
    `/Fe:${temporary}`, `/Fo:${path.join(output, `keyo-kernels-${process.pid}.obj`)}`,
    '/link', nodeLib, 'delayimp.lib', '/DELAYLOAD:node.exe',
    `/IMPLIB:${path.join(output, `keyo-kernels-${process.pid}.lib`)}`,
  ];
  let result = spawnSync('cl.exe', clArgs, { stdio: 'inherit' });
  if (result.error && result.error.code === 'ENOENT') {
    const vcvars = findWindowsVcvars();
    if (!vcvars) throw new Error('MSVC cl.exe not found. Run from a Visual Studio Developer Prompt or install Build Tools for Visual Studio.');
    const tmpBat = path.join(output, `build-${process.pid}.cmd`);
    const batLines = [
      '@echo off',
      `call "${vcvars}" >nul || exit /b 1`,
      `cl.exe ${clArgs.map(a => `"${a}"`).join(' ')}`,
    ];
    writeFileSync(tmpBat, batLines.join('\r\n') + '\r\n');
    try {
      result = spawnSync('cmd.exe', ['/d', '/c', tmpBat], { stdio: 'inherit' });
    } finally {
      rmSync(tmpBat, { force: true });
    }
  }
  for (const ext of ['.obj', '.lib', '.exp']) rmSync(path.join(output, `keyo-kernels-${process.pid}${ext}`), { force: true });
  if (result.error || result.status !== 0) {
    rmSync(temporary, { force: true });
    throw result.error ?? new Error('KEYO Windows native kernel compilation failed.');
  }
  renameSync(temporary, path.join(output, 'keyo-kernels.node'));
  console.log('Built KEYO native CPU kernel (Windows MSVC). Select it explicitly with KEYO_CPU_KERNEL=native.');
} else if (['linux', 'darwin'].includes(process.platform)) {
  const include = process.argv[2] ?? path.join(path.dirname(path.dirname(process.execPath)), 'include/node');
  if (!existsSync(path.join(include, 'node_api.h')))
    throw new Error('Node development headers are required. Run: node native/build.mjs /path/to/include/node');
  const args = ['-std=c++17', '-O3', '-fPIC', '-shared', '-pthread', '-ffp-contract=off', '-fno-fast-math',
    '-DNAPI_VERSION=8', '-I', include, sourceFile, '-o', temporary];
  if (process.platform === 'darwin') {
    args.push('-undefined', 'dynamic_lookup');
    const macArch = process.env.KEYO_MACOS_ARCH;
    if (macArch) {
      if (!['arm64', 'x86_64'].includes(macArch)) throw new Error(`Unsupported KEYO_MACOS_ARCH: ${macArch}`);
      args.push('-arch', macArch);
    }
  }
  const result = spawnSync('c++', args, { stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    rmSync(temporary, { force: true });
    throw result.error ?? new Error('KEYO native kernel compilation failed.');
  }
  renameSync(temporary, path.join(output, 'keyo-kernels.node'));
  console.log('Built KEYO native CPU kernel. Select it explicitly with KEYO_CPU_KERNEL=native.');
} else {
  throw new Error(`Unsupported platform for native build: ${process.platform}`);
}
