// Builds small synthetic GGUF files for tests. Not a general-purpose writer.
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = s => { const t = Buffer.from(s); return Buffer.concat([u64(t.length), t]); };

export function metaValue(type, value) {
  switch (type) {
    case 'u32': return [u32(4), u32(value)];
    case 'string': return [u32(8), str(value)];
    case 'bool': return [u32(7), Buffer.from([value ? 1 : 0])];
    case 'f32': { const b = Buffer.alloc(4); b.writeFloatLE(value); return [u32(6), b]; }
    case 'strings': return [u32(9), Buffer.concat([u32(8), u64(value.length), ...value.map(str)])];
    default: throw new Error(`fixture: unknown type ${type}`);
  }
}

// metadata: [[key, type, value]]; tensors: [{name, dims, typeId, data(Buffer)}]
export function ggufBytes({ version = 3, metadata = [], tensors = [], alignment = 32, tamper = {} } = {}) {
  const meta = [...metadata];
  if (alignment !== 32) meta.push(['general.alignment', 'u32', alignment]);
  const head = [Buffer.from('GGUF'), u32(version), u64(tamper.tensorCount ?? tensors.length), u64(tamper.metaCount ?? meta.length)];
  for (const [key, type, value] of meta) head.push(str(key), ...metaValue(type, value));
  let rel = 0; const placed = [];
  for (const t of tensors) {
    const offset = tamper.offsets?.[t.name] ?? rel;
    head.push(str(t.name), u32(t.dims.length), ...t.dims.map(u64), u32(t.typeId), u64(offset));
    placed.push({ t, offset });
    rel = Math.ceil((rel + t.data.length) / alignment) * alignment;
  }
  const header = Buffer.concat(head);
  const dataStart = Math.ceil(header.length / alignment) * alignment;
  const body = Buffer.alloc(tamper.shortData ? 0 : rel);
  for (const { t, offset } of placed) if (offset + t.data.length <= body.length) t.data.copy(body, offset);
  return Buffer.concat([header, Buffer.alloc(dataStart - header.length), body]);
}

export const f32Bytes = values => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeFloatLE(v, i * 4)); return b; };
export const halfBytes = bitsList => { const b = Buffer.alloc(bitsList.length * 2); bitsList.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; };
