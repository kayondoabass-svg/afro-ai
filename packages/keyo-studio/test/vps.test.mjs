import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer, hostAllowed } from '../src/server.mjs';
import { parseKeyofile, ForkStore, contextPreset } from '../src/keyofile.mjs';
import { fixture, safetensors, writeFixture } from './fixture.mjs';

async function writeChatFixture(directory) {
  await mkdir(directory, {recursive:true});
  const f = fixture('qwen2');
  f.config.vocab_size = 259;
  for (const name of ['model.embed_tokens.weight', 'lm_head.weight']) {
    const tensor = f.tensors.get(name);
    const data = new Float32Array(259 * 4);
    data.set(tensor.data);
    f.tensors.set(name, {shape:[259,4], data});
  }
  f.tokenizer.added_tokens.push(
    {id:257, content:'<|im_start|>', special:true},
    {id:258, content:'<|im_end|>', special:true},
  );
  await Promise.all([
    writeFile(path.join(directory,'config.json'), JSON.stringify(f.config)),
    writeFile(path.join(directory,'tokenizer.json'), JSON.stringify(f.tokenizer)),
    writeFile(path.join(directory,'model.safetensors'), safetensors(f.tensors)),
  ]);
}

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
    const shown = await post('/api/show', {name:'helper'});
    assert.equal(shown.status, 200);
    assert.equal((await shown.json()).model_info['general.context_length'], 64);
    assert.equal((await post('/api/show', {name:'other', extra:'ignored'})).status, 400);
    const stream = await post('/api/generate', {model:'helper', prompt:'x', options:{num_predict:2}});
    assert.match(stream.headers.get('content-type'), /ndjson/);
    const lines = (await stream.text()).trim().split('\n').map(JSON.parse);
    assert.equal(lines.map(l => l.response).join(''), 'aa');
    assert.equal(lines.at(-1).done_reason, 'length');
    const openStream = await post('/v1/completions', {model:'helper', prompt:'x', max_tokens:2, stream:true});
    assert.doesNotMatch(await openStream.text(), /"usage":/);
    const openUsage = await post('/v1/completions', {model:'helper', prompt:'x', max_tokens:2, stream:true, stream_options:{include_usage:true}});
    assert.match(await openUsage.text(), /"prompt_tokens":1/);
    for (const body of [{prompt:'x', format:'json'}, {prompt:'x', options:{num_ctx:2048}}, {prompt:'x', options:{num_ctx:-1}}, {prompt:'x', options:{mirostat:1}}, {prompt:'x', model:'other'}, {prompt:'x', raw:'false'}])
      assert.equal((await post('/api/generate', body)).status, 400);
    const openai = await (await post('/v1/completions', {model:'helper', prompt:'x'})).json();
    assert.equal(openai.choices[0].text, 'aaa'); assert.equal(openai.model, 'helper');
    // The fixture has no chat template: reaching generation proves the fields were accepted.
    const chat = await post('/v1/chat/completions', {messages:[{role:'developer', content:[{type:'text', text:'Hi'}]}], max_completion_tokens:2, n:1, user:'u', stream:true, stream_options:{include_usage:true}});
    assert.equal(chat.status, 422);
    const badChoice = await post('/v1/chat/completions', {messages:[{role:'user', content:'Hi'}], tool_choice:{type:'function'}});
    assert.equal(badChoice.status, 400);
    const image = await post('/v1/chat/completions', {messages:[{role:'user', content:[{type:'image_url', image_url:{url:'https://example.invalid/x.png'}}]}]});
    assert.equal(image.status, 400);
  } finally { await runner.close(); await rm(directory, {recursive:true, force:true}); }
});

test('OpenAI and Ollama chat routes generate with KEYO ChatML templates', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'keyo-chat-vps-'));
  await writeChatFixture(directory);
  const token = 'chat-test-credential-not-a-real-secret';
  const runner = await startServer({directory, token, port:0, name:'chat-model'});
  const base = `http://127.0.0.1:${runner.port}`;
  const headers = {Authorization:`Bearer ${token}`, 'Content-Type':'application/json'};
  const post = (url, body) => fetch(base + url, {method:'POST', headers, body:JSON.stringify(body)});
  try {
    assert.equal(runner.info.chatTemplate, 'chatml');
    const openai = await (await post('/v1/chat/completions', {
      model:'chat-model', messages:[{role:'developer',content:'Be short.'},{role:'user',content:[{type:'text',text:'Hi'}]}], max_completion_tokens:3,
    })).json();
    assert.equal(openai.choices[0].message.content, 'aaa');
    const ollama = await (await post('/api/chat', {
      model:'chat-model', messages:[{role:'user',content:'Hi'}], options:{num_predict:3}, stream:false,
    })).json();
    assert.equal(ollama.message.content, 'aaa');
    assert.equal(ollama.done, true);
  } finally { await runner.close(); await rm(directory,{recursive:true,force:true}); }
});
