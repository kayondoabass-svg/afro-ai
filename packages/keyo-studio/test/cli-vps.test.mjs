import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { writeFixture } from './fixture.mjs';

test('CLI creates a Keyofile fork and serves it under its fork name', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'keyo-cli-'));
  const model = path.join(home, 'fixture-model');
  await writeFixture(model);
  const recipe = path.join(home, 'Keyofile');
  await writeFile(recipe, `FROM ${model}\nSYSTEM Be concise.\nPARAMETER max_tokens 3\n`);
  const cli = fileURLToPath(new URL('../bin/keyo.mjs', import.meta.url));
  const env = {...process.env, HOME:home, USERPROFILE:home, KEYO_API_TOKEN:'cli-test-token-12345678901234567890'};
  let server;
  try {
    execFileSync(process.execPath, [cli, 'create', 'helper', '-f', recipe], {env, encoding:'utf8'});
    assert.equal(execFileSync(process.execPath, [cli, 'forks'], {env, encoding:'utf8'}).trim(), 'helper');
    server = spawn(process.execPath, [cli, 'serve', 'helper', '--port', '0'], {env, stdio:['ignore','pipe','pipe']});
    let output = '';
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CLI did not become ready: ${output}`)), 5000);
      server.stdout.on('data', chunk => {
        output += chunk;
        if (output.includes('KEYO CPU runner ready:')) { clearTimeout(timer); resolve(); }
      });
      server.once('exit', code => { clearTimeout(timer); reject(new Error(`CLI exited early (${code}): ${output}`)); });
    });
    await ready;
    const port = Number(output.match(/127\.0\.0\.1:(\d+)/)?.[1]);
    assert.ok(port > 0);
    const headers = {Authorization:`Bearer ${env.KEYO_API_TOKEN}`, 'Content-Type':'application/json'};
    const modelList = await (await fetch(`http://127.0.0.1:${port}/v1/models`, {headers})).json();
    assert.equal(modelList.data[0].id, 'helper');
    const response = await fetch(`http://127.0.0.1:${port}/v1/completions`, {
      method:'POST', headers, body:JSON.stringify({model:'helper',prompt:'x'}),
    });
    assert.equal((await response.json()).choices[0].text, 'aaa');
  } finally {
    if (server && server.exitCode === null) {
      const exited = once(server, 'exit');
      server.kill('SIGTERM');
      await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
      if (server.exitCode === null) server.kill('SIGKILL');
    }
    await rm(home, {recursive:true, force:true});
  }
});
