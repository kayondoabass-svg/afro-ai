import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { GgufFile } from '../src/gguf.mjs';
import { cpuKernel } from '../src/cpu-kernel.mjs';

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
