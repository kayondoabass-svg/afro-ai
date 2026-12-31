import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {KEYO_VERSION} from '../packages/keyo-studio/src/version.mjs';

// Published releases are immutable. Never repack an existing version on a mirror:
// clean hosts need not have Capacitor-generated files or identical npm tar output.
export const publishedVersion='0.3.0-alpha.4';
export const publishedAssets={
  'afro-ai-keyo-studio-0.3.0-alpha.4.tgz':'85d467942b39d17bd61837638a8f53c40ee8cefe906d92d04b0446f7903ca370',
  'KEYO-Studio-0.3.0-alpha.4-source.zip':'c91c107b1d8106a76c5c96d7b68a3e0527dd6face6d12c4d71f3ff2d0710191d',
  'KEYO-Studio-0.3.0-alpha.4-release-notes.md':'442b8e17157c00c13fbb994a995ffe05cf146ea70be51c3f9317e1103d92dfe9',
  'KEYO-Studio-0.3.0-alpha.4-SHA256SUMS.txt':'16dea8cacdcbd10a7d66b68c428e0c6aebfc8a3173d47d8e6ea74b4d4b868433',
  'KEYO-Studio-0.3.0-alpha.4-release-files.zip':'c288419775944e9ba74e8247f215623b12cdfb1efc31721925292406017c1a38',
  'KEYO-Studio-0.3.0-alpha.4-huggingface-upload.zip':'0ba2cb0740b61aab603a973c7361ead0983a322f52d33ef27b690b66ca5f3a71',
};
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function syncPublishedKeyoRelease({root=process.cwd(),fetcher=fetch}={}) {
  if(KEYO_VERSION!==publishedVersion)throw new Error('Pin and verify the new published release before deployment.');
  const directory=path.join(root,'dist/keyo-studio');
  const manifest=JSON.parse(await fs.readFile(path.join(directory,'release.json'),'utf8'));
  if(manifest.version!==publishedVersion)throw new Error('Built release version mismatch.');
  const downloaded={};
  for(const [name,expected] of Object.entries(publishedAssets)) {
    const response=await fetcher(`https://github.com/kayondoabass-svg/keyo-studio/releases/download/v${publishedVersion}/${name}`,{signal:AbortSignal.timeout(60000)});
    if(!response.ok)throw new Error(`Published release download failed: ${name}, HTTP ${response.status}`);
    const chunks=[];let size=0;
    for await(const chunk of response.body) {
      size+=chunk.length;
      if(size>16*1024*1024)throw new Error('Published asset exceeds the release size limit.');
      chunks.push(chunk);
    }
    const bytes=Buffer.concat(chunks);
    if(sha(bytes)!==expected)throw new Error(`Published release checksum mismatch: ${name}`);
    downloaded[name]=bytes;
  }
  // Validate every download before replacing any build output.
  const prefix=`KEYO-Studio-${publishedVersion}`;
  const sourceName=`afro-ai-keyo-studio-${publishedVersion}.tgz`;
  const sourceZip=downloaded[`${prefix}-source.zip`];
  const hfZip=downloaded[`${prefix}-huggingface-upload.zip`];
  const AdmZip=createRequire(import.meta.url)('adm-zip');
  const files=bytes=>new AdmZip(bytes).getEntries().filter(e=>!e.isDirectory).map(e=>e.entryName);
  const sourceFiles=files(sourceZip),hfFiles=files(hfZip);
  if(!sourceFiles.includes('src/engine.mjs')||!hfFiles.includes(sourceName))throw new Error('Published archive layout mismatch.');
  const source=downloaded[sourceName];
  manifest.sha256=sha(source);manifest.bytes=source.length;
  manifest.files=sourceFiles.filter(n=>n!=='.gitignore'&&!n.startsWith('.github/'));
  for(const asset of manifest.releaseAssets) {
    const bytes=downloaded[asset.filename];
    if(!bytes)throw new Error('Unrecognized website release asset.');
    asset.bytes=bytes.length;asset.sha256=sha(bytes);
  }
  Object.assign(manifest.manualUpload,{bytes:sourceZip.length,sha256:sha(sourceZip),files:sourceFiles});
  Object.assign(manifest.huggingFaceUpload,{bytes:hfZip.length,sha256:sha(hfZip),files:hfFiles});
  for(const [name,bytes] of Object.entries(downloaded))await fs.writeFile(path.join(directory,name),bytes);
  await fs.writeFile(path.join(directory,manifest.manualUpload.filename),sourceZip);
  await fs.writeFile(path.join(directory,manifest.huggingFaceUpload.filename),hfZip);
  await fs.writeFile(path.join(directory,'release.json'),JSON.stringify(manifest,null,2));
  return {version:publishedVersion,assets:Object.keys(downloaded).length,sha256:manifest.sha256};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  if(!process.argv.includes('--execute'))throw new Error('Explicit --execute required.');
  console.log('Published KEYO mirror verified:',await syncPublishedKeyoRelease());
}
