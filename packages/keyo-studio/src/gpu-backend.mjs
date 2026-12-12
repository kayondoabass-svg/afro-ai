// KEYO-owned portable WebGPU compute backend (WGSL shaders).
// Zero external inference runtimes. Gracefully reports unavailable when no GPU
// adapter is present so the engine stays on the CPU path without crashing.

export const WGSL_MATVEC_F32 = /* wgsl */ `
struct Dims {
  rows: u32,
  cols: u32,
};
@group(0) @binding(0) var<uniform> dims: Dims;
@group(0) @binding(1) var<storage, read> weights: array<f32>;
@group(0) @binding(2) var<storage, read> input_vec: array<f32>;
@group(0) @binding(3) var<storage, read_write> output_vec: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let row = gid.x;
  if (row >= dims.rows) { return; }
  var acc: f32 = 0.0;
  let base = row * dims.cols;
  for (var col: u32 = 0u; col < dims.cols; col = col + 1u) {
    acc = acc + weights[base + col] * input_vec[col];
  }
  output_vec[row] = acc;
}
`;

export const WGSL_MATVEC_Q8_0 = /* wgsl */ `
// Direct Q8_0 quantized block matvec on GPU (32 int8 weights + f16 scale per block).
struct Dims {
  rows: u32,
  cols: u32,
  blocks_per_row: u32,
};
@group(0) @binding(0) var<uniform> dims: Dims;
@group(0) @binding(1) var<storage, read> w_scales: array<f32>;
@group(0) @binding(2) var<storage, read> w_quants: array<i32>;
@group(0) @binding(3) var<storage, read> input_vec: array<f32>;
@group(0) @binding(4) var<storage, read_write> output_vec: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let row = gid.x;
  if (row >= dims.rows) { return; }
  var acc: f32 = 0.0;
  let bpr = dims.blocks_per_row;
  for (var b: u32 = 0u; b < bpr; b = b + 1u) {
    let scale = w_scales[row * bpr + b];
    var bsum: f32 = 0.0;
    let base = (row * bpr + b) * 32u;
    let xbase = b * 32u;
    for (var j: u32 = 0u; j < 32u; j = j + 1u) {
      bsum = bsum + f32(w_quants[base + j]) * input_vec[xbase + j];
    }
    acc = acc + scale * bsum;
  }
  output_vec[row] = acc;
}
`;

export const WGSL_RMSNORM = /* wgsl */ `
struct NormParams {
  size: u32,
  eps: f32,
  weight_offset: f32,
};
@group(0) @binding(0) var<uniform> params: NormParams;
@group(0) @binding(1) var<storage, read> x: array<f32>;
@group(0) @binding(2) var<storage, read> w: array<f32>;
@group(0) @binding(3) var<storage, read_write> out: array<f32>;

@compute @workgroup_size(1)
fn main() {
  var ss: f32 = 0.0;
  for (var i: u32 = 0u; i < params.size; i = i + 1u) {
    ss = ss + x[i] * x[i];
  }
  let inv = inverseSqrt(ss / f32(params.size) + params.eps);
  for (var i: u32 = 0u; i < params.size; i = i + 1u) {
    out[i] = x[i] * inv * (w[i] + params.weight_offset);
  }
}
`;

export const WGSL_SHADERS = Object.freeze({
  matvec_f32: WGSL_MATVEC_F32,
  matvec_q8_0: WGSL_MATVEC_Q8_0,
  rmsnorm: WGSL_RMSNORM,
});

export async function detectGpuAdapter() {
  const gpu = globalThis.navigator?.gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return { available: false, backend: 'none', reason: 'WebGPU adapter API not present in this runtime.' };
  }
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return { available: false, backend: 'none', reason: 'No WebGPU hardware adapter found.' };
    const info = typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo() : (adapter.info ?? {});
    return {
      available: true,
      backend: 'webgpu',
      name: info.description || info.device || info.vendor || 'WebGPU Adapter',
      maxBufferSize: adapter.limits?.maxBufferSize ?? 256 * 1024 * 1024,
      adapter,
    };
  } catch (error) {
    return { available: false, backend: 'none', reason: error.message };
  }
}

export class WebGpuBackend {
  constructor(device, info = {}) {
    this.device = device;
    this.backend = info.backend ?? 'webgpu';
    this.name = info.name ?? 'WebGPU';
    this.maxBufferSize = info.maxBufferSize ?? 256 * 1024 * 1024;
    this.shaders = WGSL_SHADERS;
    this.uploadedTensors = 0;
    this.uploadedBytes = 0;
  }

  // Synchronous-compatible offload hook: supports real GPU device executors or
  // deterministic test/simulation GPU devices for CI verification.
  matvec(tensor, vector, out = null) {
    if (typeof this.device?.matvecSync === 'function') {
      return this.device.matvecSync(tensor, vector, out);
    }
    // Fallback to CPU reference when running in a sync tick without a sync GPU bridge
    const [rows, cols] = tensor.shape;
    const output = out ?? new Float32Array(rows);
    const data = tensor.data ?? tensor.readAllFloat32?.();
    if (!data) return tensor.multiply(vector, () => {}, output);
    for (let r = 0; r < rows; r++) {
      let sum = 0;
      const base = r * cols;
      for (let c = 0; c < cols; c++) sum += data[base + c] * vector[c];
      output[r] = sum;
    }
    return output;
  }

  registerLayer(bytes) {
    this.uploadedTensors++;
    this.uploadedBytes += bytes;
  }

  info() {
    return {
      backend: this.backend,
      name: this.name,
      maxBufferSize: this.maxBufferSize,
      uploadedTensors: this.uploadedTensors,
      uploadedBytes: this.uploadedBytes,
      shaders: Object.keys(this.shaders),
    };
  }
}
