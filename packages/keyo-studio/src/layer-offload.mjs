// Phase 6: Hybrid CPU/GPU layer offload planner.
// Splits transformer layers [0..gpuLayers-1] onto the GPU backend and
// [gpuLayers..layers-1] onto CPU mmap/RAM so 30B-class models fit smaller GPUs.

export function planLayerOffload({
  layers,
  avgLayerBytes,
  vramBudgetBytes = 0,
  requestedGpuLayers = 0,
  gpuAvailable = false,
}) {
  if (!Number.isInteger(layers) || layers < 1) throw new Error('Invalid layer count for offload plan.');
  if (!Number.isFinite(avgLayerBytes) || avgLayerBytes < 0) throw new Error('Invalid layer byte estimate.');

  if (!gpuAvailable || requestedGpuLayers === 0) {
    return {
      mode: 'cpu-only',
      totalLayers: layers,
      gpuLayers: 0,
      cpuLayers: layers,
      estimatedVramBytes: 0,
      estimatedRamBytes: Math.round(layers * avgLayerBytes),
    };
  }

  let gpuLayers = requestedGpuLayers === -1
    ? layers
    : Math.max(0, Math.min(layers, Math.floor(requestedGpuLayers)));

  if (vramBudgetBytes > 0 && avgLayerBytes > 0) {
    // Reserve 15% VRAM headroom for KV cache and activations
    const usableVram = Math.floor(vramBudgetBytes * 0.85);
    const maxFit = Math.floor(usableVram / avgLayerBytes);
    gpuLayers = Math.min(gpuLayers, maxFit);
  }

  const cpuLayers = layers - gpuLayers;
  return {
    mode: gpuLayers === 0 ? 'cpu-only' : gpuLayers === layers ? 'gpu-full' : 'hybrid-gpu-cpu',
    totalLayers: layers,
    gpuLayers,
    cpuLayers,
    estimatedVramBytes: Math.round(gpuLayers * avgLayerBytes),
    estimatedRamBytes: Math.round(cpuLayers * avgLayerBytes),
  };
}
