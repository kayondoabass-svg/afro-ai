import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer, hostAllowed } from '../src/server.mjs';
import { parseKeyofile, ForkStore, contextPreset } from '../src/keyofile.mjs';
import { writeFixture } from './fixture.mjs';

test('Keyofile parsing is strict and forks never overwrite', async () => {
  const recipe = parseKeyofile('# demo\nFROM qwen25-05b-instruct\nSYSTEM """\nBe brief.\n"""\nPARAMETER context 1024\nPARAMETER temperature 0.5\nPARAMETER stop "END"\n');
  assert.deepEqual(recipe, {from:'qwen25-05b-instruct', system:'Be brief.', parameters:{context:1024, temperature:0.5, stop:['END']}});
  for (const bad of ['SYSTEM x', 'FROM a\nFROM b', 'FROM a\nPARAMETER context 4096', 'FROM a\nPARAMETER __proto__ 1', 'FROM a\nRUN rm', 'FROM a\nSYSTEM """open'])
    assert.throws(() => parseKeyofile(bad));
  assert.throws(() => contextPreset(4096));
  const root = await mkdtemp(path.join(os.tmpdir(), 'keyo-forks-'));
  try {
    const store = new ForkStore(root);
    await store.create('helper', recipe);
    await assert.rejects(store.create('helper', recipe), /already exists/);
    await assert.rejects(store.create('../escape', recipe), /Fork names/);
    assert.equal((await store.get('helper')).system, 'Be brief.');
    assert.equal(await store.get('/some/path'), null);
    assert.deepEqual(await store.list(), ['helper']);
  } finally { await rm(root, {recursive:true, force:true}); }
});

test('Host checks: loopback by default, listed names only when exposed', () => {
  const local = {bind:'127.0.0.1', port:4317};
  assert.ok(hostAllowed('localhost:4317', local));
  assert.ok(!hostAllowed('localhost:9999', local));
  assert.ok(!hostAllowed('evil.example', local));
  assert.ok(hostAllowed('ai.example.com', {...local, allowedHosts:['ai.example.com']}));
  const exposed = {bind:'0.0.0.0', port:4317};
  assert.ok(hostAllowed('localhost:9999', exposed));
  assert.ok(!hostAllowed('203.0.113.5:4317', exposed));
  assert.ok(!hostAllowed('localhost.evil.example', exposed));
});

test('Ollama-style routes and OpenAI client fields work over the KEYO engine', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'keyo-vps-'));
  await writeFixture(directory);
  const token = 'unit-test-credential-not-a-real-secret';
  const runner = await startServer({directory, token, port:0, name:'helper', parameters:{max_tokens:3, context:512}});
  const base = `http://127.0.0.1:${runner.port}`;
  const auth = {Authorization:`Bearer ${token}`};
  const post = (url, body) => fetch(base + url, {method:'POST', headers:{...auth, 'Content-Type':'application/json'}, body:JSON.stringify(body)});
  try {
    assert.equal((await fetch(base + '/api/tags')).status, 401);
    assert.equal((await (await fetch(base + '/api/tags', {headers:auth})).json()).models[0].name, 'helper');
    assert.equal((await (await fetch(base + '/v1/models', {headers:auth})).json()).data[0].id, 'helper');
    const single = await (await post('/api/generate', {model:'helper:latest', prompt:'x', stream:false})).json();
    assert.equal(single.response, 'aaa'); assert.equal(single.done, true); assert.equal(single.eval_count, 3);
    const stream = await post('/api/generate', {model:'helper', prompt:'x', options:{num_predict:2}});
    assert.match(stream.headers.get('content-type'), /ndjson/);
    const lines = (await stream.text()).trim().split('\n').map(JSON.parse);
    assert.equal(lines.map(l => l.response).join(''), 'aa');
    assert.equal(lines.at(-1).done_reason, 'length');
    for (const body of [{prompt:'x', format:'json'}, {prompt:'x', options:{num_ctx:2048}}, {prompt:'x', options:{mirostat:1}}, {prompt:'x', model:'other'}])
      assert.equal((await post('/api/generate', body)).status, 400);
    const openai = await (await post('/v1/completions', {model:'helper', prompt:'x'})).json();
    assert.equal(openai.choices[0].text, 'aaa'); assert.equal(openai.model, 'helper');
    // The fixture has no chat template: reaching generation proves the fields were accepted.
    const chat = await post('/v1/chat/completions', {messages:[{role:'developer', content:[{type:'text', text:'Hi'}]}], max_completion_tokens:2, n:1, user:'u', stream_options:{include_usage:true}});
    assert.equal(chat.status, 422);
  } finally { await runner.close(); await rm(directory, {recursive:true, force:true}); }
});
