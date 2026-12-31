// Per-user Windows installer (NSIS). Signed only when the owner supplies a certificate.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { credentials, describeInstaller } from './common.mjs';

const run = promisify(execFile);

async function findMakensis() {
  const candidates = [process.env.MAKENSIS, 'C:\\Program Files (x86)\\NSIS\\makensis.exe', 'makensis'].filter(Boolean);
  for (const candidate of candidates) {
    try { await run(candidate, [process.platform === 'win32' ? '/VERSION' : '-VERSION']); return candidate; } catch {}
  }
  return null;
}

export async function signWindows(file) {
  const secret = credentials(['WINDOWS_CERT_PFX_BASE64', 'WINDOWS_CERT_PASSWORD']);
  if (!secret) return false;
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'keyo-sign-'));
  try {
    const certificate = path.join(temporary, 'certificate.pfx');
    await fs.writeFile(certificate, Buffer.from(secret.WINDOWS_CERT_PFX_BASE64, 'base64'), { mode: 0o600 });
    await run(process.env.SIGNTOOL || 'signtool', ['sign', '/f', certificate, '/p', secret.WINDOWS_CERT_PASSWORD,
      '/fd', 'sha256', '/tr', 'http://timestamp.digicert.com', '/td', 'sha256', file]);
  } catch {
    // The child process error would repeat the password, so it is not rethrown.
    throw new Error(`Windows signing failed for ${path.basename(file)}.`);
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  return true;
}

export async function buildWindowsInstaller({ directory, output, version, signed }) {
  const makensis = await findMakensis();
  if (!makensis) {
    if (process.env.KEYO_REQUIRE_INSTALLER === '1') throw new Error('NSIS (makensis) is required to build the installer.');
    console.log('NSIS not found: installer skipped.');
    return;
  }
  // The uninstaller removes only what was installed, never the whole folder blindly.
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const removal = entries.map(entry => entry.isDirectory() ? `RMDir /r "$INSTDIR\\${entry.name}"` : `Delete "$INSTDIR\\${entry.name}"`).join('\r\n') + '\r\n';
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'keyo-nsis-'));
  const installer = path.join(output, `KEYO-Studio-${version}-win32-x64-setup.exe`);
  try {
    const list = path.join(temporary, 'uninstall-files.nsh');
    await fs.writeFile(list, removal);
    const flag = process.platform === 'win32' ? '/' : '-';
    const define = (name, value) => `${flag}D${name}=${value}`;
    await run(makensis, [define('VERSION', version), define('SOURCE', directory), define('OUTPUT', installer),
      define('REMOVAL', list), define('ICON', fileURLToPath(new URL('../icon.ico', import.meta.url))),
      fileURLToPath(new URL('./windows.nsi', import.meta.url))], { maxBuffer: 16 * 1024 ** 2, timeout: 600000 });
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  if (signed) await signWindows(installer);
  await describeInstaller(output, 'windows', installer, { version, platform: 'win32', architecture: 'x64', format: 'nsis', signed });
}
