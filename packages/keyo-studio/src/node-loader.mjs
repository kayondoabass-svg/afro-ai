import path from 'node:path';
import { statSync } from 'node:fs';
import { readJson, loadTensors } from './tensors.mjs';
import { cpuKernel } from './cpu-kernel.mjs';
import { ByteBPE } from './tokenizer.mjs';
import { KeyoEngine } from './engine.mjs';
import { loadGgufEngine } from './gguf-loader.mjs';

export const readNodeTokenizer = directory =>
  readJson(path.join(directory, 'tokenizer.json'), 16 * 1024 * 1024);

export async function loadNodeEngine(target, options = {}) {
  const { kernel = process.env.KEYO_CPU_KERNEL ?? 'javascript' } = options;
  let isGguf = false;
  try {
    isGguf = statSync(target).isFile() && target.toLowerCase().endsWith('.gguf');
  } catch {}
  if (isGguf) {
    return loadGgufEngine(target, options);
  }
  const config = await readJson(path.join(target, 'config.json'));
  const tokenizer = await ByteBPE.load(target, config.model_type);
  const tensors = await loadTensors(target, cpuKernel(kernel));
  try { return new KeyoEngine(config, tensors, tokenizer, path.basename(path.resolve(target)), options); }
  catch (error) { tensors.close?.(); throw error; }
}
