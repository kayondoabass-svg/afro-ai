// Keyofile: a small text recipe that "forks" a model with its own system prompt
// and default settings. It never copies or changes model weights.
import { mkdir, readFile, writeFile, readdir, unlink, lstat } from 'node:fs/promises';
import path from 'node:path';

export const CONTEXT_PRESETS = Object.freeze([512, 1024, 2048]);
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const numbers = {
  temperature: [0, 2, false], top_p: [Number.MIN_VALUE, 1, false], repeat_penalty: [0.5, 2, false],
  top_k: [1, 100, true], seed: [0, 0xffffffff, true], max_tokens: [1, 128, true], context: [512, 2048, true],
};

export function contextPreset(value) {
  const context = Number(value);
  if (!CONTEXT_PRESETS.includes(context)) throw new Error(`Context must be one of ${CONTEXT_PRESETS.join(', ')}.`);
  return context;
}

export function parseKeyofile(text) {
  if (typeof text !== 'string' || text.length > 16384) throw new Error('A Keyofile must be at most 16 KB.');
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let from, system;
  const parameters = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const fail = message => new Error(`Keyofile line ${i + 1}: ${message}`);
    const [, keyword, rest = ''] = line.match(/^(\S+)(?:\s+(.*))?$/);
    if (keyword.toUpperCase() === 'FROM') {
      if (from !== undefined || !rest) throw fail('use exactly one FROM with a model ID or path.');
      from = rest;
    } else if (keyword.toUpperCase() === 'SYSTEM') {
      if (system !== undefined) throw fail('SYSTEM may appear once.');
      if (rest.startsWith('"""')) {
        let block = rest.slice(3);
        while (!block.includes('"""')) {
          if (++i >= lines.length) throw fail('unterminated """ block.');
          block += '\n' + lines[i];
        }
        if (block.slice(block.indexOf('"""') + 3).trim()) throw fail('unexpected text after closing """.');
        system = block.slice(0, block.indexOf('"""')).trim();
      } else system = rest;
      if (!system || system.length > 8000) throw fail('SYSTEM must be 1 to 8000 characters.');
    } else if (keyword.toUpperCase() === 'PARAMETER') {
      const [, key, value] = rest.match(/^(\S+)\s+(.+)$/) ?? [];
      if (key === 'stop') {
        const stop = value.replace(/^"(.*)"$/, '$1');
        parameters.stop = [...(parameters.stop ?? []), stop];
        if (!stop || stop.length > 64 || parameters.stop.length > 4) throw fail('use up to 4 stop strings of 1 to 64 characters.');
        continue;
      }
      if (!Object.hasOwn(numbers, key ?? '') || parameters[key] !== undefined) throw fail('unknown or repeated parameter.');
      const [min, max, integer] = numbers[key], number = Number(value);
      if (!Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) throw fail(`invalid ${key}.`);
      parameters[key] = key === 'context' ? contextPreset(number) : number;
    } else throw fail('unknown instruction. Use FROM, SYSTEM or PARAMETER.');
  }
  if (!from) throw new Error('A Keyofile needs a FROM line.');
  return { from, ...(system ? { system } : {}), parameters };
}

export class ForkStore {
  constructor(root) { this.root = path.resolve(root); }
  file(name) {
    if (!NAME.test(name ?? '')) throw new Error('Fork names use lowercase letters, numbers and hyphens (64 at most).');
    return path.join(this.root, name + '.json');
  }
  async create(name, recipe) {
    const file = this.file(name);
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    try { await writeFile(file, JSON.stringify({ schema: 1, name, ...recipe }, null, 2), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code === 'EEXIST') throw new Error('That fork already exists. Delete it first; nothing was overwritten.'); throw error; }
  }
  async get(name) {
    if (!NAME.test(name ?? '')) return null;
    try {
      const file = this.file(name), stat = await lstat(file);
      if (!stat.isFile() || stat.size > 65536) throw new Error('Unsafe fork file.');
      const fork = JSON.parse(await readFile(file, 'utf8'));
      if (fork.schema !== 1 || fork.name !== name || typeof fork.from !== 'string') throw new Error('Invalid fork file.');
      return fork;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async list() {
    try { return (await readdir(this.root)).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).sort(); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  async remove(name) { await unlink(this.file(name)); }
}
