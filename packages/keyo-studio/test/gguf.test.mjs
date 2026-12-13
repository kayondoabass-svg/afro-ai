import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GgufFile } from '../src/gguf.mjs';
import { dequantize, SUPPORTED_DEQUANT } from '../src/gguf-quant.mjs';
import { ggufBytes, f32Bytes, halfBytes } from './gguf-fixture.mjs';

function withFile(bytes, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keyo-gguf-'));
  const file = path.join(dir, 'm.gguf');
  fs.writeFileSync(file, bytes);
  try { return run(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const open = (bytes, use = g => g) => withFile(bytes, file => { const g = GgufFile.open(file); try { return use(g); } finally { g.close(); } });

const sample = () => ggufBytes({
  metadata: [['general.architecture', 'string', 'llama'], ['llama.block_count', 'u32', 2], ['flag', 'bool', true],
    ['tokenizer.ggml.tokens', 'strings', ['a', 'bc', 'def']], ['rate', 'f32', 0.5]],
  tensors: [{ name: 'w.f32', dims: [4, 2], typeId: 0, data: f32Bytes([1, 2, 3, 4, 5, 6, 7, 8]) },
    { name: 'w.f16', dims: [2], typeId: 1, data: halfBytes([0x3c00, 0xc000]) }],
});

test('parses metadata, arrays and the tensor table', () => open(sample(), g => {
  assert.equal(g.version, 3);
  assert.equal(g.architecture, 'llama');
  assert.equal(g.metadata.get('llama.block_count'), 2);
  assert.equal(g.metadata.get('flag'), true);
  assert.deepEqual(g.metadata.get('tokenizer.ggml.tokens'), ['a', 'bc', 'def']);
  assert.equal(g.metadata.get('rate'), 0.5);
  assert.deepEqual(g.tensors.map(t => [t.name, t.type, t.elements]), [['w.f32', 'F32', 8], ['w.f16', 'F16', 2]]);
  assert.equal(g.dataOffset % 32, 0);
}));

test('reads and dequantizes tensor data from disk', () => open(sample(), g => {
  assert.deepEqual([...g.readFloat32('w.f32')], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...g.readFloat32('w.f16')], [1, -2]);
  assert.deepEqual([...g.readRaw('w.f32', 4, 8)], [...f32Bytes([2, 3])]);
  assert.throws(() => g.readRaw('w.f32', 28, 8), /out of bounds/);
  assert.throws(() => g.readFloat32('missing'), /No tensor/);
}));

test('Q8_0 and Q4_0 blocks dequantize to hand-computed values', () => {
  const q8 = Buffer.alloc(34); q8.writeUInt16LE(0x3800, 0); // d = 0.5
  for (let i = 0; i < 32; i++) q8.writeInt8(i - 16, 2 + i);
  assert.deepEqual([...dequantize('Q8_0', q8, 32)], Array.from({ length: 32 }, (_, i) => (i - 16) * 0.5));
  const q4 = Buffer.alloc(18); q4.writeUInt16LE(0x4000, 0); // d = 2
  for (let j = 0; j < 16; j++) q4[2 + j] = (j & 15) | ((15 - j) << 4);
  const out = dequantize('Q4_0', q4, 32);
  assert.equal(out[0], (0 - 8) * 2); assert.equal(out[16], (15 - 8) * 2); assert.equal(out[15], (15 - 8) * 2); assert.equal(out[31], (0 - 8) * 2);
});

test('dequantize rejects partial blocks and wrong byte lengths', () => {
  assert.throws(() => dequantize('Q8_0', new Uint8Array(34), 31), /whole number of blocks/);
  assert.throws(() => dequantize('Q8_0', new Uint8Array(33), 32), /byte length/);
  assert.throws(() => dequantize('Q2_K', new Uint8Array(83), 256), /byte length/);
  assert.throws(() => dequantize('Q3_K', new Uint8Array(110), 128), /whole number of blocks/);
  assert.throws(() => dequantize('IQ4_NL', new Uint8Array(17), 32), /byte length/);
  assert.throws(() => dequantize('IQ4_XS', new Uint8Array(135), 256), /byte length/);
  assert.throws(() => dequantize('Q8_K', new Uint8Array(292), 256), /not implemented/);
});

test('Q2_K, Q3_K, IQ4_NL, and IQ4_XS dequantize to exact hand-computed values', () => {
  // IQ4_NL: d = 0.5 (0x3800), byte j packs lo=j, hi=15-j
  const iq4nl = Buffer.alloc(18);
  iq4nl.writeUInt16LE(0x3800, 0);
  for (let j = 0; j < 16; j++) iq4nl[2 + j] = j | ((15 - j) << 4);
  const outNl = dequantize('IQ4_NL', iq4nl, 32);
  assert.equal(outNl[0], -127 * 0.5);
  assert.equal(outNl[8], 1 * 0.5);
  assert.equal(outNl[15], 113 * 0.5);
  assert.equal(outNl[16], 113 * 0.5);
  assert.equal(outNl[31], -127 * 0.5);

  // IQ4_XS: d = 0.5 (0x3800), sub-block 0 has ls = 34 -> dl = 0.5 * (34 - 32) = 1.0
  const iq4xs = Buffer.alloc(136);
  iq4xs.writeUInt16LE(0x3800, 0);
  iq4xs.writeUInt16LE(0x0002, 2); // high 2 bits of ib=0 = 2 (<<4 = 32)
  iq4xs[4] = 0x02; // low 4 bits of ib=0 = 2 -> ls = 34 -> dl = 1.0
  iq4xs[8] = 0x80; // lo=0 (-127), hi=8 (1)
  const outXs = dequantize('IQ4_XS', iq4xs, 256);
  assert.equal(outXs[0], -127);
  assert.equal(outXs[16], 1);

  // Q2_K: d = 1.0 (0x3c00), dmin = 0.5 (0x3800), sub-block 0 has sc=3, m=2 -> dl=3, ml=1
  const q2k = Buffer.alloc(84);
  q2k[0] = (2 << 4) | 3;
  q2k[16] = 0b00_01_10_11; // shift=0 -> 3, shift=2 -> 2, shift=4 -> 1, shift=6 -> 0
  q2k.writeUInt16LE(0x3c00, 80);
  q2k.writeUInt16LE(0x3800, 82);
  const outQ2 = dequantize('Q2_K', q2k, 256);
  assert.equal(outQ2[0], 3 * 3 - 1);

  // Q3_K: d = 1.0 (0x3c00), scale[0] = 33 -> dl = 1.0, q[0] low2 = 2, hmask[0] bit0 = 0 -> (2 - 4) = -2
  const q3k = Buffer.alloc(110);
  q3k[32] = 2; // qs[0] = 2
  q3k[96] = 1; // low 4 bits of scale[0] = 1
  q3k[104] = 2; // high 2 bits of scale[0] = 2 -> raw=33 -> signed=+1
  q3k.writeUInt16LE(0x3c00, 108);
  const outQ3 = dequantize('Q3_K', q3k, 256);
  assert.equal(outQ3[0], -2);
  // With hmask[0] bit0 = 1 -> (2 - 0) = +2
  q3k[0] = 1;
  assert.equal(dequantize('Q3_K', q3k, 256)[0], 2);
});

test('matches the independent Python gguf reference exactly for every supported type', () => {
  const dir = new URL('./fixtures/gguf-ref/', import.meta.url);
  const expected = JSON.parse(fs.readFileSync(new URL('ref.expected.json', dir), 'utf8'));
  const g = GgufFile.open(new URL('ref.gguf', dir).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  try {
    const seen = new Set();
    for (const t of g.tensors) {
      const out = g.readFloat32(t.name); seen.add(t.type);
      assert.equal(out.length, expected[t.name].length);
      for (let i = 0; i < out.length; i++) assert.ok(Object.is(out[i], Math.fround(expected[t.name][i])), `${t.name}[${i}]`);
    }
    assert.equal(seen.size, 11);
    for (const type of seen) assert.ok(SUPPORTED_DEQUANT.includes(type), `Expected ${type} in SUPPORTED_DEQUANT`);
  } finally { g.close(); }
});

const rejects = (bytes, pattern) => withFile(bytes, file => assert.throws(() => GgufFile.open(file), pattern));
const good = () => ({ metadata: [['general.architecture', 'string', 'llama']],
  tensors: [{ name: 'a', dims: [4], typeId: 0, data: f32Bytes([1, 2, 3, 4]) }] });

test('rejects malformed and hostile files', () => {
  const ok = ggufBytes(good());
  rejects(Buffer.concat([Buffer.from('GGUX'), ok.subarray(4)]), /bad magic/);
  rejects(ggufBytes({ ...good(), version: 1 }), /Unsupported GGUF version/);
  rejects(ok.subarray(0, 30), /Truncated|Not a regular|exceed the header/);
  rejects(ggufBytes({ ...good(), tamper: { tensorCount: 2 ** 40 } }), /too many tensors/);
  rejects(ggufBytes({ ...good(), tamper: { metaCount: 100000 } }), /too many metadata/);
  rejects(ggufBytes({ ...good(), tamper: { tensorCount: 50000 } }), /exceed the header/);
  rejects(ggufBytes({ ...good(), tamper: { offsets: { a: 2 ** 33 } } }), /beyond the end|not aligned/);
  rejects(ggufBytes({ ...good(), tamper: { offsets: { a: 5 } } }), /not aligned/);
  rejects(ggufBytes({ ...good(), tamper: { shortData: true } }), /beyond the end|no tensor data/);
  rejects(ggufBytes({ metadata: [['k', 'u32', 1], ['k', 'u32', 2]], tensors: [] }), /Duplicate GGUF metadata/);
  rejects(ggufBytes({ tensors: [good().tensors[0], good().tensors[0]] }), /Duplicate GGUF tensor/);
  rejects(ggufBytes({ tensors: [{ name: 'a', dims: [0], typeId: 0, data: Buffer.alloc(0) }] }), /empty dimension/);
  rejects(ggufBytes({ tensors: [{ name: 'a', dims: [33], typeId: 8, data: Buffer.alloc(34) }] }), /block size/);
  rejects(ggufBytes({ metadata: [['general.alignment', 'u32', 24]], tensors: [] }), /alignment/);
});

test('rejects overlapping tensors', () => {
  const t = n => ({ name: n, dims: [4], typeId: 0, data: f32Bytes([1, 2, 3, 4]) });
  rejects(ggufBytes({ tensors: [t('a'), t('b')], tamper: { offsets: { a: 0, b: 0 } } }), /overlap/);
});

test('reports unknown tensor types without failing the parse, and refuses to read them', () => {
  const bytes = ggufBytes({ tensors: [{ name: 'x', dims: [4], typeId: 99, data: Buffer.alloc(16) }] });
  open(bytes, g => {
    assert.equal(g.tensors[0].type, 'UNKNOWN_99');
    assert.equal(g.tensors[0].dequantizable, false);
    assert.throws(() => g.readFloat32('x'), /not supported yet/);
    assert.throws(() => g.readRaw('x'), /unsupported type/);
  });
});

test('closed files refuse reads', () => {
  const g = withFile(sample(), file => GgufFile.open(file));
  g.close();
  assert.throws(() => g.readRaw('w.f32'), /closed/);
});
