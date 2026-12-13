import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {KEYO_VERSION} from '../packages/keyo-studio/src/version.mjs';

// Published releases are immutable. Never repack an existing version on a mirror:
// clean hosts need not have Capacitor-generated files or identical npm tar output.
export const publishedVersion='0.3.0-alpha.1';
export const publishedAssets={
  'afro-ai-keyo-studio-0.3.0-alpha.1.tgz':'98c6b76ad9b9de714b1b50db7e803fa93d608deba6df45e154f41df000c2edcd',
  'KEYO-Studio-0.3.0-alpha.1-source.zip':'8bf037d915e9189f3a2e91f4ab3ecb27a0355c369d02bd8030c4692df02f7ff3',
  'KEYO-Studio-0.3.0-alpha.1-release-notes.md':'939ea32a137a7b2cd79321acefbe408544891f75606a2dee98fffebef117eb76',
  'KEYO-Studio-0.3.0-alpha.1-SHA256SUMS.txt':'896178ed795f151282e15cf372fbb01e2ed11c77f762b0b3e751b31d8a4d7d3f',
  'KEYO-Studio-0.3.0-alpha.1-release-files.zip':'bad215f7dab738d652635bf7a70871f8333d943c3bb99fa5b38c5c08da15b91c',
  'KEYO-Studio-0.3.0-alpha.1-huggingface-upload.zip':'90930587f81351d5f95a007fe2a79d095152e0bd0f431a0e8ac854df3069583b',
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
