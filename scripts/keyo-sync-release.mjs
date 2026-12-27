import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {KEYO_VERSION} from '../packages/keyo-studio/src/version.mjs';

// Published releases are immutable. Never repack an existing version on a mirror:
// clean hosts need not have Capacitor-generated files or identical npm tar output.
export const publishedVersion='0.3.0-alpha.3';
export const publishedAssets={
  'afro-ai-keyo-studio-0.3.0-alpha.3.tgz':'da39dda3324367cddd975f6b1111b2286273bdc87fb5ab65728a2b37a9fa5683',
  'KEYO-Studio-0.3.0-alpha.3-source.zip':'4fe9e1a4e50de3b25f2534b699c032910691a607829f5a7b3221f7e6fa7e8a14',
  'KEYO-Studio-0.3.0-alpha.3-release-notes.md':'dba66c0bf2d877b7b4836236155d8ade07a56918b89a6d72131e970ab8de6ffd',
  'KEYO-Studio-0.3.0-alpha.3-SHA256SUMS.txt':'57cb4dcb775486aab1e50295054ee4526f3b83a4a22947f208681c1103f53044',
  'KEYO-Studio-0.3.0-alpha.3-release-files.zip':'49a43e9c2a711134638e9fef078483d322778a541726720c3a1249ebc948dba4',
  'KEYO-Studio-0.3.0-alpha.3-huggingface-upload.zip':'899e30cd062233b7bf201c521eb50c395a223f1eb2930e05316e1eaf1f877e2d',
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
