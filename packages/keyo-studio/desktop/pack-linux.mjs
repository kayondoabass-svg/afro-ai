import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { buildAppImage } from './installers/linux.mjs';

const run=promisify(execFile);
if (process.platform !== 'linux') throw new Error('This builder produces Linux packages only. Windows/macOS are not yet verified.');
const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const pkg=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
const require=createRequire(import.meta.url);
const electronRoot=path.dirname(require.resolve('electron/package.json'));
const electron=JSON.parse(await fs.readFile(path.join(electronRoot,'package.json'),'utf8'));
const checksums=JSON.parse(await fs.readFile(path.join(electronRoot,'checksums.json'),'utf8'));
const output=path.resolve(process.argv[2] || path.join(os.tmpdir(),'keyo-desktop-releases'));
await fs.mkdir(output,{recursive:true});
const name=`KEYO-Studio-${pkg.version}-linux-${process.arch}`;
const directory=path.join(output,name);
// Never erase an existing release or unrelated user directory.
await fs.mkdir(directory);
try {
  await fs.stat(path.join(electronRoot,'dist','electron'));
  await fs.cp(path.join(electronRoot,'dist'),directory,{recursive:true});
} catch {
  const archiveName=`electron-v${electron.version}-linux-${process.arch}.zip`;
  const expected=checksums[archiveName];
  if (!/^[a-f0-9]{64}$/.test(expected??'')) throw new Error('Missing pinned official Electron checksum.');
  const runtime=path.join(directory,archiveName), h=await fs.open(runtime,'wx',0o600);
  try {
    const r=await fetch(`https://github.com/electron/electron/releases/download/v${electron.version}/${archiveName}`);
    if (!r.ok||!r.body) throw new Error(`Official runtime download failed: HTTP ${r.status}`);
    let bytes=0; const hash=createHash('sha256');
    for await (const chunk of r.body) {
      bytes+=chunk.length; if (bytes>300*1024**2) throw new Error('Runtime exceeds package size budget.');
      hash.update(chunk); let offset=0;
      while (offset<chunk.length) {
        const res=await h.write(chunk,offset,chunk.length-offset);
        if (!res.bytesWritten) throw new Error('Runtime write stalled.');
        offset+=res.bytesWritten;
      }
    }
    if (hash.digest('hex')!==expected) throw new Error('Official runtime checksum mismatch.');
  } finally { await h.close(); }
  await run('unzip',['-q',runtime,'-d',directory],{timeout:120000});
  await fs.unlink(runtime);
}
await fs.rm(path.join(directory,'resources/default_app.asar'),{force:true});
await fs.rename(path.join(directory,'electron'),path.join(directory,'keyo-studio'));
const appDirectory=path.join(directory,'resources/app');
await fs.mkdir(appDirectory,{recursive:true});
async function copySource(directory,prefix='') {
  for (const entry of await fs.readdir(directory,{withFileTypes:true})) {
    const relative=prefix+entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Source symlink refused: ${relative}`);
    if (entry.isDirectory() && ['src','native','desktop','desktop/renderer','desktop/renderer/locales','bin'].includes(relative))
      await copySource(path.join(directory,entry.name),relative+'/');
    else if (entry.isFile() && (['package.json','LICENSE','README.md','CONTRIBUTING.md','SECURITY.md','bin/keyo.mjs'].includes(relative) ||
      /^src\/[a-z0-9-]+\.mjs$/.test(relative) || ['native/kernels.cc','native/build.mjs'].includes(relative) || /^desktop\/[a-z-]+\.(?:mjs|cjs|md|png|ico|icns)$/.test(relative) ||
      /^desktop\/renderer\/[a-z-]+\.(?:html|css|mjs|svg|png)$/.test(relative) ||
      /^desktop\/renderer\/locales\/[a-z-]+\.mjs$/.test(relative))) {
      const target=path.join(appDirectory,relative);
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.copyFile(path.join(directory,entry.name),target);
    }
  }
}
await copySource(root);
const nativeAddon = path.join(root, 'native/generated/keyo-kernels.node');
let hasNative = false;
try {
  await fs.stat(nativeAddon);
  await fs.mkdir(path.join(appDirectory, 'native/generated'), { recursive: true });
  await fs.copyFile(nativeAddon, path.join(appDirectory, 'native/generated/keyo-kernels.node'));
  hasNative = true;
} catch {}
const filename=`${name}.tar.gz`;
await run('tar',['-czf',path.join(output,filename),'-C',output,name],{timeout:180000});
const hash=createHash('sha256'); for await (const chunk of createReadStream(path.join(output,filename))) hash.update(chunk);
const bytes=(await fs.stat(path.join(output,filename))).size;
const release={name:'KEYO Studio',version:pkg.version,platform:'linux',architecture:process.arch,filename,bytes,sha256:hash.digest('hex'),
  electronVersion:electron.version,signed:false,modelsIncluded:false,engine:'keyo-cpu',cpuKernel:hasNative?'native':'javascript',
  modelLimits:'4 GiB single / 32 GiB indexed checkpoint, 512 token context',nativeStatus:'unsigned developer alpha'};
await fs.writeFile(path.join(output,'release.json'),JSON.stringify(release,null,2));
console.log(JSON.stringify(release,null,2));
await buildAppImage({directory,output,version:pkg.version});
