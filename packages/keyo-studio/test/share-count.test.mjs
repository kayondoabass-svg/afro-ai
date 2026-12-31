import test from 'node:test';
import assert from 'node:assert/strict';
import {shareDownloadCount} from '../src/share-count.mjs';

test('a shared count carries only model, channel, OS and the country choice', async () => {
  let sent;
  await shareDownloadCount('qwen25-05b-instruct', {channel:'cli', platform:'win32', request:async (_url, init) => { sent = JSON.parse(init.body); }});
  assert.deepEqual(sent, {modelId:'qwen25-05b-instruct', channel:'cli', os:'windows', shareCountry:false});
  await shareDownloadCount('qwen25-05b-instruct', {channel:'cli', platform:'linux', request:async () => { throw new Error('offline'); }});
});
