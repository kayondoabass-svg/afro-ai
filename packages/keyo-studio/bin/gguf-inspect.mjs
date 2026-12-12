#!/usr/bin/env node
// Usage: node bin/gguf-inspect.mjs MODEL.gguf [--bandwidth GB_PER_SECOND] [--tensors]
// Prints what a GGUF file contains and the memory-bandwidth CEILING for CPU decoding.
// The ceiling is an upper bound (tokens/s <= bandwidth / bytes read per token), not a benchmark.
import { GgufFile } from '../src/gguf.mjs';
import { SUPPORTED_DEQUANT } from '../src/gguf-quant.mjs';

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && a !== args[args.indexOf('--bandwidth') + 1]);
if (!file) { console.error('Usage: gguf-inspect.mjs MODEL.gguf [--bandwidth GB/s] [--tensors]'); process.exit(2); }
const bwIndex = args.indexOf('--bandwidth');
const bandwidths = bwIndex >= 0 ? [Number(args[bwIndex + 1])] : [50, 100, 400];
if (bandwidths.some(b => !(b > 0))) { console.error('--bandwidth must be a positive number of GB/s.'); process.exit(2); }

const gib = n => (n / 1024 ** 3).toFixed(2) + ' GiB';
const g = GgufFile.open(file);
try {
  const arch = g.architecture ?? 'unknown', m = key => g.metadata.get(`${arch}.${key}`);
  console.log(`File:         ${file} (${gib(g.fileSize)})`);
  console.log(`GGUF version: ${g.version}   Architecture: ${arch}   Name: ${g.metadata.get('general.name') ?? '-'}`);
  console.log(`Layers: ${m('block_count') ?? '-'}   Context: ${m('context_length') ?? '-'}   Embedding: ${m('embedding_length') ?? '-'}   Heads: ${m('attention.head_count') ?? '-'}/${m('attention.head_count_kv') ?? '-'}`);
  const tokens = g.metadata.get('tokenizer.ggml.tokens');
  console.log(`Tokenizer: ${g.metadata.get('tokenizer.ggml.model') ?? '-'} (${tokens ? tokens.length : '-'} tokens)   Chat template: ${g.metadata.has('tokenizer.chat_template') ? 'yes' : 'no'}`);
  const experts = m('expert_count'), used = m('expert_used_count');
  if (experts) console.log(`Mixture of experts: ${used ?? '?'} of ${experts} experts active per token`);

  const byType = new Map();
  let total = 0;
  for (const t of g.tensors) {
    const row = byType.get(t.type) ?? { tensors: 0, bytes: 0 };
    row.tensors++; row.bytes += t.bytes ?? 0; total += t.bytes ?? 0; byType.set(t.type, row);
  }
  console.log('\nTensor types:');
  for (const [type, row] of [...byType].sort((a, b) => b[1].bytes - a[1].bytes))
    console.log(`  ${type.padEnd(10)} ${String(row.tensors).padStart(5)} tensors  ${gib(row.bytes).padStart(11)}  ${SUPPORTED_DEQUANT.includes(type) ? 'reference dequantizer: yes' : 'NOT SUPPORTED YET'}`);
  const unsupported = g.tensors.filter(t => !t.dequantizable);
  console.log(`\nWeights: ${gib(total)}   Tensors the engine cannot read yet: ${unsupported.length}`);

  // Bytes streamed per generated token (decode is memory-bandwidth bound on CPUs).
  const embedding = g.tensorByName.get('token_embd.weight');
  let perToken = total;
  if (embedding && g.tensorByName.has('output.weight')) perToken -= embedding.bytes; // embedding is a single-row lookup
  if (experts && used) {
    const expertBytes = g.tensors.filter(t => t.name.includes('_exps')).reduce((n, t) => n + (t.bytes ?? 0), 0);
    perToken = perToken - expertBytes + expertBytes * used / experts;
  }
  console.log(`Approx. bytes read per token: ${gib(perToken)}`);
  for (const bw of bandwidths) console.log(`  Ceiling at ${String(bw).padStart(3)} GB/s memory bandwidth: ${(bw * 1e9 / perToken).toFixed(1)} tokens/s`);
  console.log('  (Upper bound only. Real speed also depends on kernels, threads, prompt processing and the KV cache.)');
  if (args.includes('--tensors')) for (const t of g.tensors) console.log(`  ${t.name}  [${t.dims.join(' x ')}]  ${t.type}`);
} finally { g.close(); }
