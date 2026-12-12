// KEYO-owned GGUF tensor-type table and plain-JavaScript dequantizers.
// These are the correctness reference: slow, readable, and bit-checked against an
// independent implementation (see test/gguf-reference.py). Fast quantized
// matrix-vector kernels must reproduce their output before they are trusted.
import { halfToFloat } from './math.mjs';

const f = Math.fround;
const half = Float32Array.from({ length: 65536 }, (_, i) => halfToFloat(i));
const bits = new DataView(new ArrayBuffer(4));

// id -> [name, elementsPerBlock, bytesPerBlock]
const TABLE = [
  [0, 'F32', 1, 4], [1, 'F16', 1, 2], [2, 'Q4_0', 32, 18], [3, 'Q4_1', 32, 20],
  [6, 'Q5_0', 32, 22], [7, 'Q5_1', 32, 24], [8, 'Q8_0', 32, 34], [9, 'Q8_1', 32, 36],
  [10, 'Q2_K', 256, 84], [11, 'Q3_K', 256, 110], [12, 'Q4_K', 256, 144], [13, 'Q5_K', 256, 176],
  [14, 'Q6_K', 256, 210], [15, 'Q8_K', 256, 292], [20, 'IQ4_NL', 32, 18], [23, 'IQ4_XS', 256, 136],
  [24, 'I8', 1, 1], [25, 'I16', 1, 2], [26, 'I32', 1, 4], [27, 'I64', 1, 8], [28, 'F64', 1, 8], [30, 'BF16', 1, 2],
  [39, 'MXFP4', 32, 17],
];
const BY_ID = new Map(TABLE.map(([id, name, blockSize, typeSize]) => [id, { id, name, blockSize, typeSize }]));
export const typeInfo = id => BY_ID.get(id) ?? null;

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const i8 = v => (v << 24) >> 24;

function scaleMin(scales, j) {
  return j < 4
    ? [scales[j] & 63, scales[j + 4] & 63]
    : [(scales[j + 4] & 15) | ((scales[j - 4] >> 6) << 4), (scales[j + 4] >> 4) | ((scales[j] >> 6) << 4)];
}

const KERNELS = {
  F32(src, out, n) { const v = new DataView(src.buffer, src.byteOffset, src.byteLength); for (let i = 0; i < n; i++) out[i] = v.getFloat32(i * 4, true); },
  F16(src, out, n) { for (let i = 0; i < n; i++) out[i] = half[u16(src, i * 2)]; },
  BF16(src, out, n) { for (let i = 0; i < n; i++) { bits.setUint32(0, u16(src, i * 2) << 16, true); out[i] = bits.getFloat32(0, true); } },
  Q8_0(src, out, n) {
    for (let b = 0, o = 0; b < n / 32; b++, o += 34) {
      const d = half[u16(src, o)];
      for (let j = 0; j < 32; j++) out[b * 32 + j] = d * i8(src[o + 2 + j]);
    }
  },
  Q4_0(src, out, n) {
    for (let b = 0, o = 0; b < n / 32; b++, o += 18) {
      const d = half[u16(src, o)];
      for (let j = 0; j < 16; j++) {
        out[b * 32 + j] = d * ((src[o + 2 + j] & 15) - 8);
        out[b * 32 + j + 16] = d * ((src[o + 2 + j] >> 4) - 8);
      }
    }
  },
  Q4_1(src, out, n) {
    for (let b = 0, o = 0; b < n / 32; b++, o += 20) {
      const d = half[u16(src, o)], m = half[u16(src, o + 2)];
      for (let j = 0; j < 16; j++) {
        out[b * 32 + j] = f(f(d * (src[o + 4 + j] & 15)) + m);
        out[b * 32 + j + 16] = f(f(d * (src[o + 4 + j] >> 4)) + m);
      }
    }
  },
  Q5_0(src, out, n) {
    for (let b = 0, o = 0; b < n / 32; b++, o += 22) {
      const d = half[u16(src, o)], qh = (src[o + 2] | (src[o + 3] << 8) | (src[o + 4] << 16) | (src[o + 5] << 24)) >>> 0;
      for (let j = 0; j < 16; j++) {
        const lo = (src[o + 6 + j] & 15) | (((qh >>> j) << 4) & 16);
        const hi = (src[o + 6 + j] >> 4) | ((qh >>> (j + 12)) & 16);
        out[b * 32 + j] = d * (lo - 16);
        out[b * 32 + j + 16] = d * (hi - 16);
      }
    }
  },
  Q5_1(src, out, n) {
    for (let b = 0, o = 0; b < n / 32; b++, o += 24) {
      const d = half[u16(src, o)], m = half[u16(src, o + 2)];
      const qh = (src[o + 4] | (src[o + 5] << 8) | (src[o + 6] << 16) | (src[o + 7] << 24)) >>> 0;
      for (let j = 0; j < 16; j++) {
        const lo = (src[o + 8 + j] & 15) | (((qh >>> j) << 4) & 16);
        const hi = (src[o + 8 + j] >> 4) | ((qh >>> (j + 12)) & 16);
        out[b * 32 + j] = f(f(d * lo) + m);
        out[b * 32 + j + 16] = f(f(d * hi) + m);
      }
    }
  },
  Q4_K(src, out, n) {
    for (let b = 0, o = 0; b < n / 256; b++, o += 144) {
      const d = half[u16(src, o)], dmin = half[u16(src, o + 2)], scales = src.subarray(o + 4, o + 16);
      let qs = o + 16, is = 0, y = b * 256;
      for (let j = 0; j < 256; j += 64) {
        const [s1, m1] = scaleMin(scales, is), [s2, m2] = scaleMin(scales, is + 1);
        const d1 = f(d * s1), mm1 = f(dmin * m1), d2 = f(d * s2), mm2 = f(dmin * m2);
        for (let l = 0; l < 32; l++) out[y + l] = f(f(d1 * (src[qs + l] & 15)) - mm1);
        for (let l = 0; l < 32; l++) out[y + 32 + l] = f(f(d2 * (src[qs + l] >> 4)) - mm2);
        qs += 32; is += 2; y += 64;
      }
    }
  },
  Q5_K(src, out, n) {
    for (let b = 0, o = 0; b < n / 256; b++, o += 176) {
      const d = half[u16(src, o)], dmin = half[u16(src, o + 2)], scales = src.subarray(o + 4, o + 16);
      const qh = o + 16; let ql = o + 48, is = 0, y = b * 256, u1 = 1, u2 = 2;
      for (let j = 0; j < 256; j += 64) {
        const [s1, m1] = scaleMin(scales, is), [s2, m2] = scaleMin(scales, is + 1);
        const d1 = f(d * s1), mm1 = f(dmin * m1), d2 = f(d * s2), mm2 = f(dmin * m2);
        for (let l = 0; l < 32; l++) out[y + l] = f(f(d1 * ((src[ql + l] & 15) + (src[qh + l] & u1 ? 16 : 0))) - mm1);
        for (let l = 0; l < 32; l++) out[y + 32 + l] = f(f(d2 * ((src[ql + l] >> 4) + (src[qh + l] & u2 ? 16 : 0))) - mm2);
        ql += 32; is += 2; y += 64; u1 <<= 2; u2 <<= 2;
      }
    }
  },
  Q6_K(src, out, n) {
    for (let b = 0, o = 0; b < n / 256; b++, o += 210) {
      const d = half[u16(src, o + 208)];
      let ql = o, qh = o + 128, sc = o + 192, y = b * 256;
      for (let half128 = 0; half128 < 2; half128++) {
        for (let l = 0; l < 32; l++) {
          const is = l >> 4, h = src[qh + l];
          const q1 = ((src[ql + l] & 15) | (((h >> 0) & 3) << 4)) - 32;
          const q2 = ((src[ql + l + 32] & 15) | (((h >> 2) & 3) << 4)) - 32;
          const q3 = ((src[ql + l] >> 4) | (((h >> 4) & 3) << 4)) - 32;
          const q4 = ((src[ql + l + 32] >> 4) | (((h >> 6) & 3) << 4)) - 32;
          out[y + l] = f(f(d * i8(src[sc + is])) * q1);
          out[y + l + 32] = f(f(d * i8(src[sc + is + 2])) * q2);
          out[y + l + 64] = f(f(d * i8(src[sc + is + 4])) * q3);
          out[y + l + 96] = f(f(d * i8(src[sc + is + 6])) * q4);
        }
        y += 128; ql += 64; qh += 32; sc += 8;
      }
    }
  },
  // OCP MXFP4 (E2M1 4-bit floats with shared E8M0 scale, 32 elements / 17 bytes; used by gpt-oss).
  MXFP4(src, out, n) {
    const E2M1 = [0, 0.5, 1, 1.5, 2, 3, 4, 6, -0, -0.5, -1, -1.5, -2, -3, -4, -6];
    for (let b = 0, o = 0; b < n / 32; b++, o += 17) {
      const e = src[o];
      const scale = e === 0 ? 2 ** -127 : e === 255 ? NaN : 2 ** (e - 127);
      for (let j = 0; j < 16; j++) {
        const byte = src[o + 1 + j];
        out[b * 32 + j] = f(E2M1[byte & 15] * scale);
        out[b * 32 + j + 16] = f(E2M1[byte >> 4] * scale);
      }
    }
  },
};

export const SUPPORTED_DEQUANT = Object.freeze(Object.keys(KERNELS));
export const isDequantSupported = name => name in KERNELS;

export function dequantize(typeName, bytes, elements) {
  const kernel = KERNELS[typeName];
  const info = [...BY_ID.values()].find(t => t.name === typeName);
  if (!kernel || !info) throw new Error(`Dequantization of ${typeName} is not implemented yet.`);
  if (!Number.isSafeInteger(elements) || elements < 0 || elements % info.blockSize)
    throw new Error('Element count is not a whole number of blocks.');
  if (bytes.length !== elements / info.blockSize * info.typeSize) throw new Error('Tensor byte length does not match its type.');
  const out = new Float32Array(elements);
  kernel(bytes, out, elements);
  return out;
}
