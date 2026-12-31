#!/usr/bin/env node
import { mkdir, readFile, writeFile, lstat, chmod, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { KeyoEngine } from '../src/engine.mjs';
import { startServer } from '../src/server.mjs';
import { KEYO_VERSION } from '../src/version.mjs';
import { ModelLibrary } from '../src/model-library.mjs';
import { shareDownloadCount } from '../src/share-count.mjs';
import { ForkStore, parseKeyofile, contextPreset } from '../src/keyofile.mjs';

const help = `KEYO Studio LLM/SLM Runner — ${KEYO_VERSION}
Our CPU engine. No cloud AI API, no telemetry, no bundled model.
Requires Node 20+ and a supported, locally downloaded model.

keyo inspect MODEL
keyo models
keyo download MODEL_ID --accept-license apache-2.0
keyo remove-model MODEL_ID --confirm
keyo chat MODEL --prompt "Hello" [--max-tokens 32] [--mode chat|completion]
keyo serve MODEL [--port 4317] [--context 512|1024|2048]
           [--host 127.0.0.1] [--allow-host name,name] [--accept-license apache-2.0]
keyo create NAME [-f Keyofile]
keyo forks
keyo delete-fork NAME --confirm

MODEL is a model folder, a .gguf file, a downloaded model ID or a fork name.
serve --accept-license downloads a missing catalogue model first.
Download counts are not shared unless KEYO_SHARE_COUNTS=1 (add KEYO_SHARE_COUNTRY=1 for country).
Server guide (VPS and Docker): docs/VPS.md

Folder: config.json + tokenizer.json + a single checkpoint (4 GiB) or indexed shards (32 GiB), or a .gguf file.
Weights above 256 MiB use bounded-memory disk-backed or mmap CPU loading.
Architectures: GPT-Neo, Qwen2, Llama (safetensors and quantized GGUF). Unsupported variants fail explicitly.
Not yet: training or complete OpenAI/Ollama API compatibility.
`;

async function apiToken() {
  if (process.env.KEYO_API_TOKEN) return {token:process.env.KEYO_API_TOKEN, location:'KEYO_API_TOKEN environment variable'};
  const directory = path.join(os.homedir(), '.keyo-studio');
  await mkdir(directory,{recursive:true,mode:0o700});
  if ((await lstat(directory)).isSymbolicLink()) throw new Error('Refusing a symlinked credential directory.');
  if (process.platform !== 'win32') await chmod(directory,0o700);
  const file = path.join(directory,'api-token');
  try { await writeFile(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid credential file.');
  if (process.platform !== 'win32') await chmod(file,0o600);
  return {token:(await readFile(file,'utf8')).trim(),location:file};
}

const home = path.join(os.homedir(),'.keyo-studio');
const library = () => new ModelLibrary(path.join(home,'models'));
const forks = new ForkStore(path.join(home,'forks'));
// Off unless the person sets it.
const shareCount = modelId => process.env.KEYO_SHARE_COUNTS === '1'
  ? shareDownloadCount(modelId, {channel:'cli', platform:process.platform, shareCountry:process.env.KEYO_SHARE_COUNTRY === '1'})
  : undefined;

const exists = async file => { try { await stat(file); return true; } catch { return false; } };

// Turns a path, fork name or catalogue ID into a folder plus its fork settings.
async function resolveModel(reference, {acceptLicense = false} = {}) {
  const fork = await forks.get(reference);
  const target = fork ? fork.from : reference;
  const settings = {system:fork?.system, parameters:fork?.parameters ?? {}, name:fork?.name};
  const models = library();
  if (!models.catalog.some(model => model.id === target)) return {directory:target, ...settings};
  const directory = path.join(models.root, target);
  if (!await exists(directory)) {
    if (!acceptLicense) throw new Error(`Model not downloaded. Run: keyo download ${target} --accept-license apache-2.0`);
    console.log(`Downloading ${target} (Apache-2.0)...`);
    let last = 0;
    await models.download(target,{acceptLicense:true,onProgress:p=>{
      if (p.total && Date.now()-last>10000) { last=Date.now(); console.log(p.phase,`${Math.round(100*(p.received??0)/p.total)}%`); }
    }});
    await shareCount(target);
  }
  return {directory, ...settings};
}

try {
  const [command,directory,...args] = process.argv.slice(2);
  if (!command || ['help','--help','-h'].includes(command)) { console.log(help); }
  else if (['--version','version'].includes(command)) console.log(KEYO_VERSION);
  else if(['models','download','remove-model'].includes(command)){
    const models=library();
    if(command==='models'){
      if(directory||args.length)throw new Error('keyo models does not take arguments.');
      console.log(JSON.stringify(await models.list(),null,2));
    }else if(command==='download'){
      if(args.length!==2||args[0]!=='--accept-license'||args[1]!=='apache-2.0')throw new Error('Use keyo download MODEL_ID --accept-license apache-2.0');
      const abort=new AbortController();process.once('SIGINT',()=>abort.abort());
      let last=0;
      const downloaded=await models.download(directory,{acceptLicense:true,signal:abort.signal,onProgress:p=>{
        if(p.phase!=='downloading'||Date.now()-last>2000){last=Date.now();console.log(p.phase,p.file??'',`${Math.round(100*(p.received??0)/p.total)}%`);}
      }});
      console.log('Verified model ready:',downloaded);
      await shareCount(directory);
    }else{
      if(args.length!==1||args[0]!=='--confirm')throw new Error('Use --confirm to delete this managed model and its partial files. Conversations are not deleted.');
      await models.remove(directory,{confirmed:true});console.log('Managed model files removed; conversations retained.');
    }
  }
  else if (command === 'forks') {
    if (directory || args.length) throw new Error('keyo forks does not take arguments.');
    for (const name of await forks.list()) console.log(name);
  }
  else if (command === 'create') {
    if (args.length && !(args.length === 2 && args[0] === '-f')) throw new Error('Use keyo create NAME [-f Keyofile].');
    const file = path.resolve(args[1] ?? 'Keyofile');
    const recipe = parseKeyofile(await readFile(file,'utf8'));
    if (library().catalog.some(model => model.id === directory)) throw new Error('A fork cannot use a catalogue model ID as its name.');
    if (!library().catalog.some(model => model.id === recipe.from)) {
      recipe.from = path.resolve(path.dirname(file), recipe.from);
      if (!await exists(recipe.from)) throw new Error('FROM must be a catalogue model ID or an existing model path.');
    }
    await forks.create(directory, recipe);
    console.log(`Fork created: ${directory}. Start it with: keyo serve ${directory}`);
  }
  else if (command === 'delete-fork') {
    if (args.length !== 1 || args[0] !== '--confirm') throw new Error('Use --confirm to delete this fork. Model files are not deleted.');
    await forks.remove(directory); console.log('Fork deleted; model files retained.');
  }
  else {
    if (!['inspect','chat','serve'].includes(command) || !directory) throw new Error('Unknown command or missing model directory. Use keyo --help.');
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!['--prompt','--max-tokens','--port','--mode','--host','--allow-host','--context','--accept-license'].includes(args[i]) || args[i+1] === undefined || options[args[i]] !== undefined) throw new Error('Unknown, missing or repeated option.');
      options[args[i]] = args[i+1];
    }
    const allowed = command === 'chat' ? ['--prompt','--max-tokens','--mode'] : command === 'serve' ? ['--port','--host','--allow-host','--context','--accept-license'] : [];
    if (Object.keys(options).some(key => !allowed.includes(key))) throw new Error('Option is not valid for this command.');
    if (options['--accept-license'] !== undefined && options['--accept-license'] !== 'apache-2.0') throw new Error('Only --accept-license apache-2.0 is recognised.');
    const model = await resolveModel(directory, {acceptLicense:options['--accept-license'] === 'apache-2.0'});
    if (command === 'serve') {
      const credentials = await apiToken();
      const context = options['--context'] ?? model.parameters.context;
      const host = options['--host'] ?? '127.0.0.1';
      const runner = await startServer({...model,token:credentials.token,port:Number(options['--port'] ?? 4317),host,
        allowedHosts:(options['--allow-host'] ?? process.env.KEYO_ALLOWED_HOSTS ?? '').split(','),
        ...(context === undefined ? {} : {context:contextPreset(context)})});
      console.log(`KEYO CPU runner ready: http://${host}:${runner.port}\nModel: ${runner.modelName} (context ${runner.info.context_limit})\nBearer credential: ${credentials.location}\nToken values are not printed. Ctrl+C stops the runner.`);
      if (!['127.0.0.1','localhost','::1'].includes(host)) console.log('Listening beyond this machine. Traffic is not encrypted: put a TLS proxy in front, or publish the port to 127.0.0.1 only.');
      let stopping = false;
      const stop = async () => { if (stopping) return; stopping = true; await runner.close(); };
      process.once('SIGINT',stop); process.once('SIGTERM',stop);
    } else {
      const engine = await KeyoEngine.load(model.directory, model.parameters.context ? {maxContext:model.parameters.context} : {});
      try {
      if (command === 'inspect') console.log(JSON.stringify(engine.info(),null,2));
      else {
        if (!options['--prompt']) throw new Error('Provide --prompt.');
        const mode=options['--mode']??(engine.info().chatTemplate?'chat':'completion');
        if(!['chat','completion'].includes(mode))throw new Error('Mode must be chat or completion.');
        const prompt=mode==='chat'?engine.chatPrompt([...(model.system?[{role:'system',content:model.system}]:[]),{role:'user',content:options['--prompt']}]):options['--prompt'];
        const abort = new AbortController();
        process.once('SIGINT',() => abort.abort());
        for await (const event of engine.generate(prompt,{
          maxTokens:Number(options['--max-tokens'] ?? model.parameters.max_tokens ?? (engine.info().storage === 'disk' ? 4 : 32)),chat:mode==='chat',signal:abort.signal,
          temperature:model.parameters.temperature,topK:model.parameters.top_k,topP:model.parameters.top_p,
          repeatPenalty:model.parameters.repeat_penalty,seed:model.parameters.seed,stop:model.parameters.stop}))
          if (event.type === 'token') process.stdout.write(event.text);
        process.stdout.write('\n');
      }
      } finally { engine.close(); }
    }
  }
} catch (error) { console.error(`KEYO: ${error.message}`); process.exitCode = 1; }
