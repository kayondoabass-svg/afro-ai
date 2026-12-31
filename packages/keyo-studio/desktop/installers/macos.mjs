// Drag-to-Applications disk image. Developer ID signing and notarization run
// only when the owner supplies Apple credentials; otherwise the app stays ad-hoc signed.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { credentials, describeInstaller } from './common.mjs';

const run = promisify(execFile);
const NAMES = ['APPLE_CERT_P12_BASE64', 'APPLE_CERT_PASSWORD', 'APPLE_SIGNING_IDENTITY', 'APPLE_ID', 'APPLE_TEAM_ID', 'APPLE_APP_PASSWORD'];
const ENTITLEMENTS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>com.apple.security.cs.allow-jit</key><true/>
<key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
<key>com.apple.security.cs.disable-library-validation</key><true/>
</dict></plist>
`;

// Errors from these tools echo their arguments, which include passwords.
async function quiet(label, command, args, options) {
  try { return await run(command, args, { maxBuffer: 8 * 1024 ** 2, ...options }); }
  catch { throw new Error(`${label} failed.`); }
}

export async function buildMacInstaller({ app, output, version, arch, adHocSigned }) {
  if (process.platform !== 'darwin') { console.log('Disk images are built on a Mac only: installer skipped.'); return; }
  const secret = credentials(NAMES);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'keyo-dmg-'));
  const image = path.join(output, `KEYO-Studio-${version}-darwin-${arch}.dmg`);
  const keychain = path.join(temporary, 'signing.keychain-db');
  try {
    const stage = path.join(temporary, 'stage');
    await fs.mkdir(stage);
    const staged = path.join(stage, 'KEYO Studio.app');
    await run('ditto', [app, staged]);
    if (secret) {
      const password = randomBytes(24).toString('hex');
      const certificate = path.join(temporary, 'certificate.p12'), entitlements = path.join(temporary, 'entitlements.plist');
      await fs.writeFile(certificate, Buffer.from(secret.APPLE_CERT_P12_BASE64, 'base64'), { mode: 0o600 });
      await fs.writeFile(entitlements, ENTITLEMENTS);
      await quiet('Keychain setup', 'security', ['create-keychain', '-p', password, keychain]);
      await quiet('Keychain unlock', 'security', ['unlock-keychain', '-p', password, keychain]);
      await quiet('Certificate import', 'security', ['import', certificate, '-k', keychain, '-P', secret.APPLE_CERT_PASSWORD, '-T', '/usr/bin/codesign']);
      await quiet('Keychain access', 'security', ['set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', password, keychain]);
      await quiet('Signing', 'codesign', ['--force', '--deep', '--options', 'runtime', '--timestamp', '--entitlements', entitlements,
        '--keychain', keychain, '--sign', secret.APPLE_SIGNING_IDENTITY, staged], { timeout: 600000 });
    }
    await fs.symlink('/Applications', path.join(stage, 'Applications'));
    await run('hdiutil', ['create', '-volname', 'KEYO Studio', '-srcfolder', stage, '-format', 'UDZO', image], { timeout: 600000 });
    if (secret) {
      await quiet('Notarization', 'xcrun', ['notarytool', 'submit', image, '--apple-id', secret.APPLE_ID,
        '--team-id', secret.APPLE_TEAM_ID, '--password', secret.APPLE_APP_PASSWORD, '--wait'], { timeout: 1800000 });
      await quiet('Stapling', 'xcrun', ['stapler', 'staple', image]);
    }
  } finally {
    if (secret) await run('security', ['delete-keychain', keychain]).catch(() => {});
    await fs.rm(temporary, { recursive: true, force: true });
  }
  await describeInstaller(output, `macos-${arch}`, image, { version, platform: 'darwin', architecture: arch, format: 'dmg',
    adHocSigned: !secret && adHocSigned, developerIdSigned: Boolean(secret), notarized: Boolean(secret) });
}
