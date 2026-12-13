#!/usr/bin/env node
// Phase 3 benchmark: measures prefill tokens/s, time-to-first-token (TTFT),
// decode tokens/s, peak RSS, and reports exact hardware / SIMD / thread config.
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { KeyoEngine } from '../src/engine.mjs';
import { cpuKernel } from '../src/cpu-kernel.mjs';

const args = process.argv.slice(2);
const modelPath = args[0];
if (!modelPath || modelPath === '--help' || modelPath === '-h') {
  console.log('Usage: node bin/benchmark.mjs MODEL.gguf [--prompt "Hello world"] [--tokens 16] [--kernel native|javascript] [--kv f32|q8_0] [--parity]');
  process.exit(modelPath ? 0 : 1);
}

const getOpt = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] !== undefined ? args[idx + 1] : fallback;
};

const prompt = getOpt('--prompt', 'Explain why memory bandwidth limits local LLM token generation speed in two sentences.');
const maxTokens = Number(getOpt('--tokens', '16'));
const kernel = getOpt('--kernel', 'native');
const kvCacheQuant = getOpt('--kv', 'f32');
const checkParity = args.includes('--parity');

const cpuModel = os.cpus()[0]?.model ?? 'unknown';
const nativeInfo = kernel === 'native' ? cpuKernel('native').kernelInfo() : { simd: 'js', threads: 1, fma: false };

const tLoadStart = performance.now();
const engine = await KeyoEngine.load(modelPath, { kernel, kvCacheQuant });
const loadMs = performance.now() - tLoadStart;

try {
  const info = engine.info();
  const tokens = engine.tokenizer.encode(prompt, false);
  const cache = engine.cache();

  const tPrefillStart = performance.now();
  const prefillLogits = engine.forwardBatch(tokens, cache, () => {}, true);
  let logits = prefillLogits;
  const ttftMs = performance.now() - tPrefillStart;

  let parity = undefined;
  if (checkParity && kernel === 'native') {
    const jsEngine = await KeyoEngine.load(modelPath, { kernel: 'javascript', kvCacheQuant: 'f32' });
    try {
      const jsCache = jsEngine.cache();
      let refLogits;
      for (let i = 0; i < tokens.length; i++) {
        refLogits = jsEngine.forward(tokens[i], jsCache, () => {}, i === tokens.length - 1);
      }
      const n = refLogits.length;
      let sumSq = 0, maxAbsDiff = 0;
      for (let i = 0; i < n; i++) {
        const diff = Math.abs(prefillLogits[i] - refLogits[i]);
        sumSq += diff * diff;
        if (diff > maxAbsDiff) maxAbsDiff = diff;
      }
      const topK = (arr, k) => {
        const best = [];
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (best.length < k || v > best[best.length - 1].v) {
            best.push({ i, v });
            best.sort((a, b) => b.v - a.v);
            if (best.length > k) best.pop();
          }
        }
        return best.map(x => x.i);
      };
      const natTop5 = topK(prefillLogits, 5);
      const refTop5 = topK(refLogits, 5);
      const refSet = new Set(refTop5);
      const top5Overlap = natTop5.filter(id => refSet.has(id)).length;
      parity = {
        vocabSize: n,
        top1Match: natTop5[0] === refTop5[0],
        nativeTop1: natTop5[0],
        referenceTop1: refTop5[0],
        top5Overlap,
        rmse: Number(Math.sqrt(sumSq / n).toFixed(6)),
        maxAbsDiff: Number(maxAbsDiff.toFixed(6)),
      };
    } finally {
      jsEngine.close();
    }
  }

  const generated = [];
  const tDecodeStart = performance.now();
  for (let i = 0; i < maxTokens; i++) {
    let best = 0;
    for (let j = 1; j < logits.length; j++) if (logits[j] > logits[best]) best = j;
    generated.push(best);
    if (engine.eos.has(best)) break;
    if (i < maxTokens - 1) logits = engine.forward(best, cache, () => {}, true);
  }
  const decodeMs = performance.now() - tDecodeStart;

  const decodeSteps = Math.max(1, generated.length - 1);
  const report = {
    model: info.id,
    architecture: info.architecture,
    checkpointBytes: info.checkpointBytes,
    kernel: info.cpu_kernel,
    storage: info.storage,
    kvCache: info.kv_cache,
    hardware: {
      cpu: cpuModel,
      platform: `${process.platform}/${process.arch}`,
      simd: nativeInfo.simd,
      fma: Boolean(nativeInfo.fma),
      threads: nativeInfo.threads,
    },
    ...(parity ? { parity } : {}),
    metrics: {
      loadMs: Number(loadMs.toFixed(1)),
      promptTokens: tokens.length,
      ttftMs: Number(ttftMs.toFixed(1)),
      prefillTokensPerSec: Number((tokens.length / (ttftMs / 1000)).toFixed(2)),
      decodeTokens: generated.length,
      decodeMs: Number(decodeMs.toFixed(1)),
      decodeTokensPerSec: Number((decodeSteps / Math.max(decodeMs / 1000, 1e-6)).toFixed(2)),
      rssMiB: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
    },
    outputPreview: engine.tokenizer.decode(generated),
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  engine.close();
}
