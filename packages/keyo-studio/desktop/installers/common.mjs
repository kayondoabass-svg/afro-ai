import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export async function describeInstaller(output, id, file, details) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const release = { filename: path.basename(file), bytes: (await fs.stat(file)).size, sha256: hash.digest('hex'), modelsIncluded: false, ...details };
  await fs.writeFile(path.join(output, `installer-${id}-release.json`), JSON.stringify(release, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(release, null, 2));
}

// Signing is all-or-nothing: a partly configured certificate must not silently
// produce an unsigned release that someone believes is signed.
export function credentials(names, env = process.env) {
  const present = names.filter(name => env[name]);
  if (!present.length) return null;
  const missing = names.filter(name => !env[name]);
  if (missing.length) throw new Error(`Signing is partly configured. Missing: ${missing.join(', ')}`);
  return Object.fromEntries(names.map(name => [name, env[name]]));
}
