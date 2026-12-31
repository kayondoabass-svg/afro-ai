import test from 'node:test';
import assert from 'node:assert/strict';
import { DISMISSED_KEY, firstRunView, initializeFirstRun, STARTER_MODEL_ID } from '../desktop/renderer/first-run.mjs';
import { MODEL_CATALOG } from '../src/model-catalog.mjs';

const starter={id:STARTER_MODEL_ID,name:'Starter',license:'apache-2.0',repository:'Qwen/x',bytes:995_000_000,installed:false,resumable:false};
const view=(overrides={})=>firstRunView({models:[starter],freeBytes:5e9,dismissed:false,hasModel:false,...overrides});

test('starter model exists in the pinned catalogue', () => {
  assert.ok(MODEL_CATALOG.some(model => model.id === STARTER_MODEL_ID));
});

test('first run shows only when nothing is installed, loaded or skipped', () => {
  assert.equal(view().visible, true);
  assert.equal(view().size, '1.0');
  assert.equal(view({dismissed:true}).visible, false);
  assert.equal(view({hasModel:true}).visible, false);
  assert.equal(view({models:[{...starter,installed:true}]}).visible, false);
});

test('low disk space is flagged, except when resuming a partial download', () => {
  assert.equal(view({freeBytes:5e8}).lowSpace, true);
  assert.equal(view({freeBytes:5e8,models:[{...starter,resumable:true}]}).lowSpace, false);
});

function harness(overrides={}) {
  const nodes=new Map(), calls=[], values=new Map(), ready=[];
  const document={getElementById:id=>{
    if(!nodes.has(id)){const handlers={};nodes.set(id,{hidden:false,disabled:false,textContent:'',dataset:{},handlers,addEventListener:(type,fn)=>{handlers[type]=fn;}});}
    return nodes.get(id);
  }};
  const window={CustomEvent:class{constructor(type){this.type=type;}},addEventListener(){},dispatchEvent(){}};
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const bridge={
    state:async()=>({mode:'desktop',model:null}), listModels:async()=>[starter], freeSpace:async()=>5e9, onEvent(){}, cancelDownload:async()=>{},
    downloadModel:async id=>{calls.push(['download',id]);return '/models/x';},
    loadDownloaded:async id=>{calls.push(['load',id]);return {model:{id,chatTemplate:'chatml'}};},
    ...overrides,
  };
  const node=id=>document.getElementById(id);
  return {
    calls, ready, values, node,
    start:()=>initializeFirstRun({bridge,t:key=>key,document,window,storage,onReady:async state=>ready.push(state)}),
    click:async id=>{await node(id).handlers.click();},
  };
}

test('download, load and open a chat', async () => {
  const run=harness(); await run.start();
  assert.equal(run.node('first-run').hidden, false);
  await run.click('first-run-start');
  assert.deepEqual(run.calls, [['download',STARTER_MODEL_ID],['load',STARTER_MODEL_ID]]);
  assert.equal(run.ready.length, 1);
  assert.equal(run.node('first-run').hidden, true);
});

test('a failed download stays on screen and can be retried', async () => {
  let attempts=0;
  const run=harness({downloadModel:async()=>{if(++attempts===1)throw new Error('Network lost.');return '/models/x';}});
  await run.start();
  await run.click('first-run-start');
  assert.equal(run.node('first-run').hidden, false);
  assert.equal(run.node('first-run-status').textContent, 'Network lost.');
  assert.equal(run.node('first-run-start').textContent, 'firstRun.retry');
  await run.click('first-run-start');
  assert.equal(run.ready.length, 1);
});

test('a failed load retries without downloading again', async () => {
  let attempts=0, downloads=0;
  const run=harness({
    downloadModel:async()=>{downloads++;return '/models/x';},
    loadDownloaded:async id=>{if(++attempts===1)throw new Error('Load timed out.');return {model:{id}};},
  });
  await run.start();
  await run.click('first-run-start');
  await run.click('first-run-start');
  assert.equal(downloads, 1);
  assert.equal(run.ready.length, 1);
});

test('declining the licence downloads nothing, and skip is remembered', async () => {
  const run=harness({downloadModel:async()=>undefined}); await run.start();
  await run.click('first-run-start');
  assert.equal(run.ready.length, 0);
  await run.click('first-run-skip');
  assert.equal(run.node('first-run').hidden, true);
  assert.equal(run.values.get(DISMISSED_KEY), '1');
});
