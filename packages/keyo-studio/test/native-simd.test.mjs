import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { GgufFile } from '../src/gguf.mjs';
import { cpuKernel } from '../src/cpu-kernel.mjs';
import { ggufBytes } from './gguf-fixture.mjs';

const NATIVE_BUILT = existsSync(new URL('../native/generated/keyo-kernels.node', import.meta.url));
const REF_GGUF = path.join(import.meta.dirname, 'fixtures/gguf-ref/ref.gguf');

test('native SIMD kernels (AVX2+FMA / ARM NEON) match KEYO_SIMD=scalar and tiled batch sizes (1, 4, 5) across all quantized types', {
  skip: !NATIVE_BUILT && 'Native addon not built (run npm run build:native)',
}, () => {
  const native = cpuKernel('native');
  const info = native.kernelInfo();
  assert.equal(typeof info.fma, 'boolean');

  const types = [
    ['t.F32', 0, 1e-5],
    ['t.Q4_0', 2, 1e-4],
    ['t.Q5_0', 6, 1e-4],
    ['t.Q8_0', 8, 1e-4],
    ['t.Q4_K', 12, 1e-4],
    ['t.Q5_K', 13, 1e-4],
    ['t.Q6_K', 14, 1e-4],
  ];

  // Run scalar path in a child process with KEYO_SIMD=scalar
  const scalarOutJson = execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `
      import { GgufFile } from ${JSON.stringify(new URL('../src/gguf.mjs', import.meta.url).href)};
      import { cpuKernel } from ${JSON.stringify(new URL('../src/cpu-kernel.mjs', import.meta.url).href)};
      const k = cpuKernel('native');
      if (k.kernelInfo().simd !== 'scalar') throw new Error('KEYO_SIMD=scalar did not select scalar');
      const g = GgufFile.open(${JSON.stringify(REF_GGUF)});
      const mh = k.openMmap(${JSON.stringify(REF_GGUF)});
      const out = {};
      for (const [name, typeId] of ${JSON.stringify(types.map(([n, id]) => [n, id]))}) {
        const t = g.tensorByName.get(name);
        const cols = t.dims[0], rows = t.elements / cols;
        const x = Float32Array.from({ length: cols }, (_, i) => Math.sin(i * 0.23 + 0.7));
        out[name] = Array.from(k.matvecMmap(mh, t.offset, rows, cols, typeId, x));
      }
      k.closeMmap(mh);
      g.close();
      console.log(JSON.stringify(out));
    `,
  ], { env: { ...process.env, KEYO_SIMD: 'scalar' }, encoding: 'utf8' });
  const scalarOut = JSON.parse(scalarOutJson);

  const gguf = GgufFile.open(REF_GGUF);
  const mmapHandle = native.openMmap(REF_GGUF);
  try {
    for (const [name, typeId, tol] of types) {
      const t = gguf.tensorByName.get(name);
      const cols = t.dims[0], rows = t.elements / cols;
      const x0 = Float32Array.from({ length: cols }, (_, i) => Math.sin(i * 0.23 + 0.7));
      const simd1 = native.matvecMmap(mmapHandle, t.offset, rows, cols, typeId, x0);

      for (let r = 0; r < rows; r++) {
        const scale = Math.max(1.0, Math.abs(scalarOut[name][r]));
        assert.ok(
          Math.abs(simd1[r] - scalarOut[name][r]) / scale <= tol,
          `${name} AVX2 vs scalar mismatch at row ${r}: simd=${simd1[r]}, scalar=${scalarOut[name][r]}`
        );
      }

      // Test tiled prefill (batch = 4) and tiled + tail (batch = 5) with distinct inputs per token
      for (const batchSize of [4, 5]) {
        const batchIn = new Float32Array(cols * batchSize);
        const expectedRows = [];
        for (let b = 0; b < batchSize; b++) {
          const xb = Float32Array.from({ length: cols }, (_, i) => Math.sin(i * 0.23 + 0.7 + b * 0.41));
          batchIn.set(xb, b * cols);
          expectedRows.push(native.matvecMmap(mmapHandle, t.offset, rows, cols, typeId, xb));
        }
        const tiled = native.matmulMmap(mmapHandle, t.offset, rows, cols, typeId, batchIn, batchSize);
        for (let b = 0; b < batchSize; b++) {
          for (let r = 0; r < rows; r++) {
            assert.ok(
              Math.abs(tiled[b * rows + r] - expectedRows[b][r]) <= 1e-5,
              `${name} batch=${batchSize} token=${b} row=${r} diverged: got ${tiled[b * rows + r]}, expected ${expectedRows[b][r]}`
            );
          }
        }
      }
    }
  } finally {
    native.closeMmap(mmapHandle);
    gguf.close();
  }
});

test('native Q2_K, Q3_K, IQ4_NL, and IQ4_XS SIMD kernels match KEYO_SIMD=scalar, JS reference, and tiled batches (1, 4, 5)', {
  skip: !NATIVE_BUILT && 'Native addon not built (run npm run build:native)',
}, () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'keyo-q23iq4-'));
  try {
    const rows = 4, cols = 256;
    let seed = 1337;
    const nextByte = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed >>> 24) & 0xff; };
    const makeBlocks = (rowBytes, fp16Offsets) => {
      const buf = Buffer.alloc(rows * rowBytes);
      for (let i = 0; i < buf.length; i++) buf[i] = nextByte();
      // Deterministic small finite fp16 scales (0x2c00..0x3800)
      const scales = [0x2c00, 0x3000, 0x3400, 0x3800, 0xac00, 0xb000];
      for (let r = 0; r < rows; r++) {
        for (const off of fp16Offsets) {
          buf.writeUInt16LE(scales[(r + off) % scales.length], r * rowBytes + off);
        }
      }
      return buf;
    };

    const specs = [
      ['t.Q2_K', 10, makeBlocks(84, [80, 82])],
      ['t.Q3_K', 11, makeBlocks(110, [108])],
      ['t.IQ4_NL', 20, makeBlocks(8 * 18, Array.from({ length: 8 }, (_, i) => i * 18))],
      ['t.IQ4_XS', 23, makeBlocks(136, [0])],
    ];
    const file = path.join(dir, 'q23iq4.gguf');
    writeFileSync(file, ggufBytes({
      metadata: [['general.architecture', 'string', 'llama']],
      tensors: specs.map(([name, typeId, data]) => ({ name, dims: [cols, rows], typeId, data })),
    }));

    const scalarOutJson = execFileSync(process.execPath, [
      '--input-type=module',
      '-e',
      `
        import { GgufFile } from ${JSON.stringify(new URL('../src/gguf.mjs', import.meta.url).href)};
        import { cpuKernel } from ${JSON.stringify(new URL('../src/cpu-kernel.mjs', import.meta.url).href)};
        const k = cpuKernel('native');
        if (k.kernelInfo().simd !== 'scalar') throw new Error('KEYO_SIMD=scalar did not select scalar');
        const g = GgufFile.open(${JSON.stringify(file)});
        const mh = k.openMmap(${JSON.stringify(file)});
        const out = {};
        for (const [name, typeId] of ${JSON.stringify(specs.map(([n, id]) => [n, id]))}) {
          const t = g.tensorByName.get(name);
          const x = Float32Array.from({ length: ${cols} }, (_, i) => Math.sin(i * 0.19 + 0.5));
          out[name] = Array.from(k.matvecMmap(mh, t.offset, ${rows}, ${cols}, typeId, x));
        }
        k.closeMmap(mh);
        g.close();
        console.log(JSON.stringify(out));
      `,
    ], { env: { ...process.env, KEYO_SIMD: 'scalar' }, encoding: 'utf8' });
    const scalarOut = JSON.parse(scalarOutJson);

    const native = cpuKernel('native');
    const gguf = GgufFile.open(file);
    const mh = native.openMmap(file);
    try {
      const x0 = Float32Array.from({ length: cols }, (_, i) => Math.sin(i * 0.19 + 0.5));
      const xNorm = Math.hypot(...x0);
      for (const [name, typeId] of specs) {
        const t = gguf.tensorByName.get(name);
        const refW = gguf.readFloat32(name);
        const simd1 = native.matvecMmap(mh, t.offset, rows, cols, typeId, x0);
        const buf1 = native.matvecQuant(gguf.readRaw(name), x0, rows, cols, typeId);

        for (let r = 0; r < rows; r++) {
          // 1. SIMD vs KEYO_SIMD=scalar
          const scale = Math.max(1.0, Math.abs(scalarOut[name][r]));
          assert.ok(Math.abs(simd1[r] - scalarOut[name][r]) / scale <= 1e-4,
            `${name} SIMD vs scalar mismatch row ${r}: simd=${simd1[r]} scalar=${scalarOut[name][r]}`);
          assert.equal(simd1[r], buf1[r], `${name} mmap != buffer`);

          // 2. Native vs exact JS dequantize() float64 reference
          let refSum = 0, wSq = 0;
          for (let c = 0; c < cols; c++) {
            const w = refW[r * cols + c];
            refSum += w * x0[c];
            wSq += w * w;
          }
          const bound = Math.max(1e-6, Math.sqrt(wSq) * xNorm);
          assert.ok(Math.abs(simd1[r] - refSum) / bound <= 0.01,
            `${name} native vs JS ref row ${r}: native=${simd1[r]} ref=${refSum} bound=${bound}`);
        }

        // 3. Tiled prefill (batch = 4 and batch = 5)
        for (const batchSize of [4, 5]) {
          const batchIn = new Float32Array(cols * batchSize);
          const expectedRows = [];
          for (let b = 0; b < batchSize; b++) {
            const xb = Float32Array.from({ length: cols }, (_, i) => Math.sin(i * 0.19 + 0.5 + b * 0.37));
            batchIn.set(xb, b * cols);
            expectedRows.push(native.matvecMmap(mh, t.offset, rows, cols, typeId, xb));
          }
          const tiled = native.matmulMmap(mh, t.offset, rows, cols, typeId, batchIn, batchSize);
          for (let b = 0; b < batchSize; b++) {
            for (let r = 0; r < rows; r++) {
              assert.ok(Math.abs(tiled[b * rows + r] - expectedRows[b][r]) <= 1e-5,
                `${name} batch=${batchSize} token=${b} row=${r} diverged`);
            }
          }
        }
      }
    } finally {
      native.closeMmap(mh);
      gguf.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
