// KEYO-owned GGUF (v2/v3) reader. No external runtime is used or linked.
// Only the header is parsed into memory; tensor bytes stay on disk and are read
// on demand through bounded reads. Every count, length and offset is validated
// against the real file size so a malformed or hostile file fails safely.
import { openSync, closeSync, readSync, fstatSync, constants } from 'node:fs';
import { endianness } from 'node:os';
import { typeInfo, dequantize, isDequantSupported } from './gguf-quant.mjs';

export const GGUF_MAGIC = 0x46554747; // "GGUF" read as little-endian u32
export const MAX_HEADER_BYTES = 256 * 1024 ** 2;
export const MAX_TENSORS = 262144;
export const MAX_METADATA_ENTRIES = 65536;
export const MAX_STRING_BYTES = 1024 ** 2;
export const MAX_ARRAY_ITEMS = 16_000_000;
export const MAX_ARRAY_DEPTH = 3;
export const MAX_DEQUANT_ELEMENTS = 2 ** 28; // 1 GiB of float32 per single dequantized tensor
const READ_CHUNK = 1024 ** 2;
const MIN_ITEM_BYTES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 8: 8, 9: 12, 10: 8, 11: 8, 12: 8 };

const decoder = new TextDecoder('utf-8');

class HeaderReader {
  constructor(fd, fileSize) {
    this.fd = fd; this.size = fileSize; this.limit = Math.min(fileSize, MAX_HEADER_BYTES);
    this.pos = 0; this.buf = Buffer.alloc(0); this.bufStart = 0;
  }
  take(n) {
    if (!Number.isSafeInteger(n) || n < 0 || this.pos + n > this.limit)
      throw new Error('Truncated or oversized GGUF header.');
    const end = this.bufStart + this.buf.length;
    if (this.pos < this.bufStart || this.pos + n > end) {
      const length = Math.min(Math.max(n, READ_CHUNK), this.size - this.pos);
      const chunk = Buffer.allocUnsafe(length);
      for (let done = 0; done < length;) {
        const count = readSync(this.fd, chunk, done, length - done, this.pos + done);
        if (!count) throw new Error('Truncated GGUF file.');
        done += count;
      }
      this.buf = chunk; this.bufStart = this.pos;
    }
    const offset = this.pos - this.bufStart;
    this.pos += n;
    return this.buf.subarray(offset, offset + n);
  }
  u8() { return this.take(1)[0]; }
  i8() { return this.take(1).readInt8(0); }
  u16() { return this.take(2).readUInt16LE(0); }
  i16() { return this.take(2).readInt16LE(0); }
  u32() { return this.take(4).readUInt32LE(0); }
  i32() { return this.take(4).readInt32LE(0); }
  f32() { return this.take(4).readFloatLE(0); }
  f64() { return this.take(8).readDoubleLE(0); }
  u64() {
    const value = this.take(8).readBigUInt64LE(0);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('GGUF integer exceeds the safe range.');
    return Number(value);
  }
  i64() {
    const value = this.take(8).readBigInt64LE(0);
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER))
      throw new Error('GGUF integer exceeds the safe range.');
    return Number(value);
  }
  string(maxBytes = MAX_STRING_BYTES) {
    const length = this.u64();
    if (length > maxBytes) throw new Error('GGUF string is too long.');
    return decoder.decode(this.take(length));
  }
}

function readValue(reader, type, depth) {
  switch (type) {
    case 0: return reader.u8();
    case 1: return reader.i8();
    case 2: return reader.u16();
    case 3: return reader.i16();
    case 4: return reader.u32();
    case 5: return reader.i32();
    case 6: return reader.f32();
    case 7: { const v = reader.u8(); if (v > 1) throw new Error('Invalid GGUF boolean.'); return v === 1; }
    case 8: return reader.string();
    case 9: {
      if (depth >= MAX_ARRAY_DEPTH) throw new Error('GGUF arrays are nested too deeply.');
      const itemType = reader.u32(), count = reader.u64();
      if (!(itemType in MIN_ITEM_BYTES)) throw new Error(`Unknown GGUF array item type ${itemType}.`);
      if (count > MAX_ARRAY_ITEMS || count * MIN_ITEM_BYTES[itemType] > reader.limit - reader.pos)
        throw new Error('GGUF array is larger than the header allows.');
      const items = new Array(count);
      for (let i = 0; i < count; i++) items[i] = readValue(reader, itemType, depth + 1);
      return items;
    }
    case 10: return reader.u64();
    case 11: return reader.i64();
    case 12: return reader.f64();
    default: throw new Error(`Unknown GGUF value type ${type}.`);
  }
}

const alignUp = (value, alignment) => Math.ceil(value / alignment) * alignment;

// Parse the header of an already-open file descriptor.
function parseHeader(fd, fileSize) {
  const reader = new HeaderReader(fd, fileSize);
  if (reader.u32() !== GGUF_MAGIC) throw new Error('Not a GGUF file (bad magic).');
  const version = reader.u32();
  if (version !== 2 && version !== 3) throw new Error(`Unsupported GGUF version ${version}; only v2 and v3 are read.`);
  const tensorCount = reader.u64(), metadataCount = reader.u64();
  if (tensorCount > MAX_TENSORS) throw new Error('GGUF declares too many tensors.');
  if (metadataCount > MAX_METADATA_ENTRIES) throw new Error('GGUF declares too many metadata entries.');
  // Each tensor entry and metadata entry needs at least 8+ bytes, so absurd counts fail before any loop.
  if (tensorCount * 24 + metadataCount * 13 > reader.limit - reader.pos)
    throw new Error('GGUF counts exceed the header size.');

  const metadata = new Map();
  for (let i = 0; i < metadataCount; i++) {
    const key = reader.string(256);
    if (!key) throw new Error('GGUF metadata key is empty.');
    if (metadata.has(key)) throw new Error(`Duplicate GGUF metadata key "${key}".`);
    metadata.set(key, readValue(reader, reader.u32(), 0));
  }

  let alignment = 32;
  if (metadata.has('general.alignment')) {
    alignment = metadata.get('general.alignment');
    if (!Number.isInteger(alignment) || alignment < 1 || alignment > 65536 || (alignment & (alignment - 1)))
      throw new Error('Invalid general.alignment.');
  }

  const raw = [], names = new Set();
  for (let i = 0; i < tensorCount; i++) {
    const name = reader.string(255);
    if (!name) throw new Error('GGUF tensor name is empty.');
    if (names.has(name)) throw new Error(`Duplicate GGUF tensor "${name}".`);
    names.add(name);
    const dimCount = reader.u32();
    if (dimCount < 1 || dimCount > 4) throw new Error(`Tensor "${name}" has an unsupported rank.`);
    const dims = [];
    let elements = 1;
    for (let d = 0; d < dimCount; d++) {
      const size = reader.u64();
      if (size < 1) throw new Error(`Tensor "${name}" has an empty dimension.`);
      elements *= size;
      if (!Number.isSafeInteger(elements) || elements > 2 ** 40) throw new Error(`Tensor "${name}" is too large.`);
      dims.push(size);
    }
    raw.push({ name, dims, elements, typeId: reader.u32(), relativeOffset: reader.u64() });
  }

  const dataOffset = alignUp(reader.pos, alignment);
  if (tensorCount && dataOffset > fileSize) throw new Error('GGUF has no tensor data.');
  const tensors = raw.map(t => {
    const info = typeInfo(t.typeId);
    let bytes = null;
    if (info) {
      if (t.dims[0] % info.blockSize) throw new Error(`Tensor "${t.name}" row length is not a multiple of the ${info.name} block size.`);
      bytes = t.elements / info.blockSize * info.typeSize;
    }
    if (t.relativeOffset % alignment) throw new Error(`Tensor "${t.name}" offset is not aligned.`);
    const offset = dataOffset + t.relativeOffset;
    if (offset > fileSize || (bytes !== null && offset + bytes > fileSize))
      throw new Error(`Tensor "${t.name}" extends beyond the end of the file.`);
    return { name: t.name, dims: t.dims, elements: t.elements, typeId: t.typeId,
      type: info ? info.name : `UNKNOWN_${t.typeId}`, offset, bytes, dequantizable: info ? isDequantSupported(info.name) : false };
  });
  const ordered = tensors.filter(t => t.bytes !== null).sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < ordered.length; i++)
    if (ordered[i].offset < ordered[i - 1].offset + ordered[i - 1].bytes)
      throw new Error(`Tensors "${ordered[i - 1].name}" and "${ordered[i].name}" overlap.`);
  return { version, metadata, alignment, dataOffset, fileSize, tensors };
}

export class GgufFile {
  #fd; #closed = false;
  constructor(fd, info) {
    this.#fd = fd;
    Object.assign(this, info);
    this.tensorByName = new Map(info.tensors.map(t => [t.name, t]));
  }
  static open(filename) {
    if (endianness() !== 'LE') throw new Error('GGUF reading requires a little-endian machine.');
    const fd = openSync(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size < 24) throw new Error('Not a regular GGUF file.');
      return new GgufFile(fd, parseHeader(fd, stat.size));
    } catch (error) { closeSync(fd); throw error; }
  }
  close() { if (!this.#closed) { this.#closed = true; closeSync(this.#fd); } }
  get architecture() { return this.metadata.get('general.architecture') ?? null; }
  // Raw (still quantized) bytes of a tensor range, as one bounded read.
  readRaw(name, start = 0, length) {
    if (this.#closed) throw new Error('GGUF file is closed.');
    const tensor = this.tensorByName.get(name);
    if (!tensor) throw new Error(`No tensor named "${name}".`);
    if (tensor.bytes === null) throw new Error(`Tensor "${name}" has an unsupported type.`);
    length ??= tensor.bytes - start;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 || start + length > tensor.bytes)
      throw new Error('Tensor byte range is out of bounds.');
    const out = new Uint8Array(length);
    for (let done = 0; done < length;) {
      const count = readSync(this.#fd, out, done, length - done, tensor.offset + start + done);
      if (!count) throw new Error('Truncated tensor data.');
      done += count;
    }
    return out;
  }
  // Full dequantization to float32. Intended for the reference path and small tensors.
  readFloat32(name) {
    const tensor = this.tensorByName.get(name);
    if (!tensor) throw new Error(`No tensor named "${name}".`);
    if (!tensor.dequantizable) throw new Error(`Tensor "${name}" type ${tensor.type} is not supported yet.`);
    if (tensor.elements > MAX_DEQUANT_ELEMENTS) throw new Error(`Tensor "${name}" is too large to dequantize at once.`);
    return dequantize(tensor.type, this.readRaw(name), tensor.elements);
  }
}
