// Portable, KEYO-owned typed-array CPU kernels. No platform or provider imports.
export function halfToFloat(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 31, mantissa = bits & 1023;
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return exponent ? sign * (1 + mantissa / 1024) * 2 ** (exponent - 15) : sign * mantissa * 2 ** -24;
}

export function matvec(tensor, vector, guard = () => {}, out = null) {
  if (tensor.multiply) return tensor.multiply(vector, guard, out);
  const [rows, cols] = tensor.shape;
  if (cols !== vector.length) throw new Error('Matrix/vector shape mismatch.');
  const result = out ?? new Float32Array(rows);
  for (let row = 0; row < rows; row++) {
    if ((row & 127) === 0) guard();
    let sum = 0;
    const base = row * cols;
    for (let col = 0; col < cols; col++) sum += tensor.data[base + col] * vector[col];
    result[row] = sum;
  }
  return result;
}

export function matmulBatch(tensor, inputs, batchSize, guard = () => {}, out = null) {
  const [rows, cols] = tensor.shape;
  if (inputs.length !== batchSize * cols) throw new Error('Batched matrix/vector shape mismatch.');
  const result = out ?? new Float32Array(batchSize * rows);
  if (tensor.multiplyBatch) return tensor.multiplyBatch(inputs, batchSize, guard, result);
  if (tensor.multiply) {
    for (let b = 0; b < batchSize; b++) {
      guard();
      const vec = inputs.subarray(b * cols, (b + 1) * cols);
      const rowOut = result.subarray(b * rows, (b + 1) * rows);
      const r = tensor.multiply(vec, guard, rowOut);
      if (r !== rowOut) rowOut.set(r);
    }
    return result;
  }
  for (let b = 0; b < batchSize; b++) {
    guard();
    const inBase = b * cols;
    const outBase = b * rows;
    for (let row = 0; row < rows; row++) {
      let sum = 0;
      const wBase = row * cols;
      for (let col = 0; col < cols; col++) sum += tensor.data[wBase + col] * inputs[inBase + col];
      result[outBase + row] = sum;
    }
  }
  return result;
}

export function normalizeInto(out, x, weight, bias, epsilon, rms = false, weightOffset = 0) {
  const n = x.length;
  let mean = 0;
  if (!rms) {
    for (let i = 0; i < n; i++) mean += x[i];
    mean /= n;
  }
  let variance = 0;
  for (let i = 0; i < n; i++) {
    const diff = x[i] - mean;
    variance += diff * diff;
  }
  const scale = 1 / Math.sqrt(variance / n + epsilon);
  if (bias) {
    for (let i = 0; i < n; i++) out[i] = (x[i] - mean) * scale * (weight[i] + weightOffset) + bias[i];
  } else if (weightOffset !== 0) {
    for (let i = 0; i < n; i++) out[i] = (x[i] - mean) * scale * (weight[i] + weightOffset);
  } else {
    for (let i = 0; i < n; i++) out[i] = (x[i] - mean) * scale * weight[i];
  }
  return out;
}

// Per-head RMSNorm (used by Qwen3 QK-Norm before RoPE).
export function rmsNormHeadsInPlace(vec, headSize, weight, epsilon, weightOffset = 0) {
  for (let base = 0; base < vec.length; base += headSize) {
    let sumSq = 0;
    for (let d = 0; d < headSize; d++) {
      const v = vec[base + d];
      sumSq += v * v;
    }
    const scale = 1 / Math.sqrt(sumSq / headSize + epsilon);
    for (let d = 0; d < headSize; d++) {
      vec[base + d] = vec[base + d] * scale * (weight[d] + weightOffset);
    }
  }
  return vec;
}

export function normalize(x, weight, bias, epsilon, rms = false) {
  return normalizeInto(new Float32Array(x.length), x, weight, bias, epsilon, rms);
}

export function softmax(x) {
  let max = -Infinity;
  for (let i = 0; i < x.length; i++) if (x[i] > max) max = x[i];
  if (!Number.isFinite(max)) throw new Error('Non-finite attention scores.');
  const values = new Float64Array(x.length);
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    const e = Math.exp(x[i] - max);
    values[i] = e;
    sum += e;
  }
  for (let i = 0; i < x.length; i++) values[i] /= sum;
  return values;
}

export const gelu = x => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3)));

export function buildRopeTables(maxContext, headSize, theta, yarn = null) {
  const half = headSize >> 1;
  const invFreq = new Float64Array(half);
  let mscale = 1.0;
  if (yarn && yarn.factor > 1) {
    const factor = yarn.factor;
    const origCtx = yarn.original_context_length ?? 4096;
    const betaFast = yarn.beta_fast ?? 32;
    const betaSlow = yarn.beta_slow ?? 1;
    mscale = yarn.attn_factor ?? (0.1 * Math.log(factor) + 1.0);
    const findCorrDim = numRot => (headSize * Math.log(origCtx / (numRot * 2 * Math.PI))) / (2 * Math.log(theta));
    const low = Math.max(0, Math.floor(findCorrDim(betaFast)));
    const high = Math.min(half - 1, Math.ceil(findCorrDim(betaSlow)));
    for (let i = 0; i < half; i++) {
      const baseFreq = 1 / (theta ** (2 * i / headSize));
      const ramp = low === high ? (i < low ? 0 : 1) : Math.min(1, Math.max(0, (i - low) / (high - low)));
      // Low dimensions (high freq) keep extrapolation; high dimensions (low freq) interpolate by 1/factor.
      invFreq[i] = baseFreq * (1 - ramp) + (baseFreq / factor) * ramp;
    }
  } else {
    for (let i = 0; i < half; i++) invFreq[i] = 1 / (theta ** (2 * i / headSize));
  }
  const cos = new Float32Array(maxContext * half);
  const sin = new Float32Array(maxContext * half);
  for (let pos = 0; pos < maxContext; pos++) {
    const row = pos * half;
    for (let i = 0; i < half; i++) {
      const angle = pos * invFreq[i];
      cos[row + i] = Math.cos(angle) * mscale;
      sin[row + i] = Math.sin(angle) * mscale;
    }
  }
  return { cos, sin, half, mscale };
}

export function rotaryInPlace(vector, position, headSize, tables, layout = 'half') {
  const half = tables.half;
  const tableBase = position * half;
  const { cos, sin } = tables;
  if (layout === 'interleaved') {
    for (let base = 0; base < vector.length; base += headSize) {
      for (let i = 0; i < half; i++) {
        const c = cos[tableBase + i], s = sin[tableBase + i];
        const idx = base + 2 * i;
        const a = vector[idx], b = vector[idx + 1];
        vector[idx] = a * c - b * s;
        vector[idx + 1] = b * c + a * s;
      }
    }
  } else {
    for (let base = 0; base < vector.length; base += headSize) {
      for (let i = 0; i < half; i++) {
        const c = cos[tableBase + i], s = sin[tableBase + i];
        const a = vector[base + i], b = vector[base + i + half];
        vector[base + i] = a * c - b * s;
        vector[base + i + half] = b * c + a * s;
      }
    }
  }
  return vector;
}

export function rotary(vector, position, headSize, theta, layout = 'half') {
  const output = vector.slice();
  const half = headSize >> 1;
  if (layout === 'interleaved') {
    for (let base = 0; base < vector.length; base += headSize) {
      for (let i = 0; i < half; i++) {
        const angle = position / theta ** (2 * i / headSize);
        const c = Math.cos(angle), s = Math.sin(angle);
        const a = vector[base + 2 * i], b = vector[base + 2 * i + 1];
        output[base + 2 * i] = a * c - b * s;
        output[base + 2 * i + 1] = b * c + a * s;
      }
    }
  } else {
    for (let base = 0; base < vector.length; base += headSize) {
      for (let i = 0; i < half; i++) {
        const angle = position / theta ** (2 * i / headSize);
        const c = Math.cos(angle), s = Math.sin(angle);
        const a = vector[base + i], b = vector[base + i + half];
        output[base + i] = a * c - b * s;
        output[base + i + half] = b * c + a * s;
      }
    }
  }
  return output;
}
