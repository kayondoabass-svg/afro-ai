"""Regenerate the GGUF parity fixture with the independent `gguf` Python package.

    pip install -r test/requirements.txt   # includes gguf + numpy
    python3 test/gguf-reference.py test/fixtures/gguf-ref

Writes ref.gguf (one tensor per supported type, random finite blocks) and
ref.expected.json (float32 values from gguf.quants.dequantize). The Node test
test/gguf.test.mjs must reproduce every value exactly.
"""
import json, sys
import numpy as np
import gguf
from gguf import GGMLQuantizationType as T

out = sys.argv[1] if len(sys.argv) > 1 else "test/fixtures/gguf-ref"
rng = np.random.default_rng(20261212)
ROWS, COLS = 2, 256

# type -> (bytes per 256-element row, [(byte offset, kind)] of fp16 scale fields)
QUANT = {
    T.Q4_0: (8 * 18, [(i * 18, 0) for i in range(8)]),
    T.Q4_1: (8 * 20, [(i * 20 + k, 0) for i in range(8) for k in (0, 2)]),
    T.Q5_0: (8 * 22, [(i * 22, 0) for i in range(8)]),
    T.Q5_1: (8 * 24, [(i * 24 + k, 0) for i in range(8) for k in (0, 2)]),
    T.Q8_0: (8 * 34, [(i * 34, 0) for i in range(8)]),
    T.Q2_K: (84, [(80, 0), (82, 0)]),
    T.Q3_K: (110, [(108, 0)]),
    T.Q4_K: (144, [(0, 0), (2, 0)]),
    T.Q5_K: (176, [(0, 0), (2, 0)]),
    T.Q6_K: (210, [(208, 0)]),
    T.IQ4_NL: (8 * 18, [(i * 18, 0) for i in range(8)]),
    T.IQ4_XS: (136, [(0, 0)]),
}

def raw_blocks(row_bytes, fields):
    data = rng.integers(0, 256, size=(ROWS, row_bytes), dtype=np.uint8)
    for r in range(ROWS):
        for off, _ in fields:
            data[r, off:off + 2] = np.frombuffer(np.float16(rng.normal(0, 0.05)).tobytes(), dtype=np.uint8)
    return data

w = gguf.GGUFWriter(f"{out}/ref.gguf", "llama")
expected = {}
f32 = rng.normal(size=(ROWS, COLS)).astype(np.float32)
w.add_tensor("t.F32", f32); expected["t.F32"] = f32.ravel().tolist()
f16 = rng.normal(size=(ROWS, COLS)).astype(np.float16)
w.add_tensor("t.F16", f16); expected["t.F16"] = f16.astype(np.float32).ravel().tolist()
bf = (rng.normal(size=(ROWS, COLS)).astype(np.float32).view(np.uint32) >> 16).astype(np.uint16)
w.add_tensor("t.BF16", bf, raw_dtype=T.BF16)
expected["t.BF16"] = (bf.astype(np.uint32) << 16).view(np.float32).ravel().tolist()
for qtype, (row_bytes, fields) in QUANT.items():
    data = raw_blocks(row_bytes * (COLS // 256) if qtype in (T.Q2_K, T.Q3_K, T.Q4_K, T.Q5_K, T.Q6_K, T.IQ4_XS) else row_bytes, fields)
    w.add_tensor(f"t.{qtype.name}", data, raw_dtype=qtype)
    expected[f"t.{qtype.name}"] = gguf.quants.dequantize(data, qtype).astype(np.float32).ravel().tolist()
w.write_header_to_file(); w.write_kv_data_to_file(); w.write_tensors_to_file(); w.close()
json.dump(expected, open(f"{out}/ref.expected.json", "w"))
print("wrote", len(expected), "tensors")
