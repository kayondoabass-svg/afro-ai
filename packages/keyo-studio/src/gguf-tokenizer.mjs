// KEYO-owned GGUF tokenizer supporting:
//   - tokenizer.ggml.model = "gpt2"  (byte-level BPE: Qwen2/2.5, Llama 3, SmolLM2, GPT-2)
//   - tokenizer.ggml.model = "llama" (SentencePiece BPE with scores & <0xNN> byte fallback)
import { byteAlphabet } from './tokenizer.mjs';

const encoder = new TextEncoder();
const CONTRACTION = "'(?:[sS]|[tT]|[rR][eE]|[vV][eE]|[mM]|[lL][lL]|[dD])";
const GPT_PATTERN = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
const QWEN_PATTERN = new RegExp(`${CONTRACTION}|[^\\r\\n\\p{L}\\p{N}]?\\p{L}+|\\p{N}| ?[^\\s\\p{L}\\p{N}]+[\\r\\n]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+`, 'gu');
const LLAMA_PATTERN = new RegExp(`${CONTRACTION}|[^\\r\\n\\p{L}\\p{N}]?\\p{L}+|\\p{N}{1,3}| ?[^\\s\\p{L}\\p{N}]+[\\r\\n]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+`, 'gu');

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function selectPrePattern(pre, arch) {
  if (pre === 'qwen2') return { pattern: QWEN_PATTERN, individualDigits: false };
  if (pre === 'llama-bpe' || pre === 'llama3') return { pattern: LLAMA_PATTERN, individualDigits: false };
  if (pre === 'smollm') return { pattern: GPT_PATTERN, individualDigits: true };
  if (arch === 'qwen2') return { pattern: QWEN_PATTERN, individualDigits: false };
  if (arch === 'llama') return { pattern: LLAMA_PATTERN, individualDigits: false };
  return { pattern: GPT_PATTERN, individualDigits: false };
}

export class GgufTokenizer {
  constructor(metadata, arch) {
    const model = metadata.get('tokenizer.ggml.model');
    const tokens = metadata.get('tokenizer.ggml.tokens');
    if (!Array.isArray(tokens) || !tokens.length) throw new Error('GGUF file is missing tokenizer.ggml.tokens.');
    if (model !== 'gpt2' && model !== 'llama')
      throw new Error(`Unsupported GGUF tokenizer model "${model}". Supported: gpt2, llama.`);

    this.model = model;
    this.tokens = tokens;
    this.vocab = new Map();
    this.ids = new Map();
    this.special = new Map();
    this.literal = new Map();
    this.byteTokens = new Map(); // byte value (0..255) -> token id (for SentencePiece)
    this.byteTokenValues = new Map(); // token id -> byte value

    const tokenTypes = metadata.get('tokenizer.ggml.token_type') ?? null;
    for (let id = 0; id < tokens.length; id++) {
      const text = tokens[id];
      this.ids.set(id, text);
      if (!this.vocab.has(text)) this.vocab.set(text, id);
      const ttype = tokenTypes ? tokenTypes[id] : 1;
      // GGUF token types: 1=NORMAL, 2=UNKNOWN, 3=CONTROL, 4=USER_DEFINED, 5=UNUSED, 6=BYTE
      if (ttype === 3) {
        this.special.set(text, id);
      } else if (ttype === 4) {
        this.literal.set(text, id);
      } else if (ttype === 6 && model === 'llama') {
        const m = /^<0x([0-9A-Fa-f]{2})>$/.exec(text);
        if (m) {
          const b = parseInt(m[1], 16);
          this.byteTokens.set(b, id);
          this.byteTokenValues.set(id, b);
        }
      }
    }

    // Ensure BOS / EOS / EOT tokens are registered as special even if token_type was omitted.
    for (const key of ['tokenizer.ggml.bos_token_id', 'tokenizer.ggml.eos_token_id', 'tokenizer.ggml.eot_token_id']) {
      const id = metadata.get(key);
      if (Number.isInteger(id) && id >= 0 && id < tokens.length) {
        this.special.set(tokens[id], id);
      }
    }

    this.bosId = metadata.get('tokenizer.ggml.bos_token_id') ?? null;
    this.eosId = metadata.get('tokenizer.ggml.eos_token_id') ?? null;
    this.addBos = metadata.get('tokenizer.ggml.add_bos_token') ?? (model === 'llama');
    this.addSpacePrefix = metadata.get('tokenizer.ggml.add_space_prefix') ?? (model === 'llama');

    const makePattern = keys => keys.length
      ? new RegExp(`(${keys.sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})`, 'gu')
      : null;
    this.literalPattern = makePattern([...this.literal.keys()]);
    this.addedPattern = makePattern([...this.literal.keys(), ...this.special.keys()]);

    if (model === 'gpt2') {
      const merges = metadata.get('tokenizer.ggml.merges') ?? [];
      this.ranks = new Map(merges.map((merge, idx) => [merge, idx]));
      this.alphabet = byteAlphabet();
      const pre = metadata.get('tokenizer.ggml.pre');
      const selected = selectPrePattern(pre, arch);
      this.pattern = selected.pattern;
      this.individualDigits = selected.individualDigits;
      this.cache = new Map();
    } else {
      // SentencePiece BPE ('llama'): merge pairs by highest vocab score
      this.scores = metadata.get('tokenizer.ggml.scores') ?? null;
    }
  }

  bpeGpt2(text) {
    if (this.cache.has(text)) return this.cache.get(text);
    const tokens = [...text];
    while (tokens.length > 1) {
      let best = Infinity, selected = -1;
      for (let i = 0; i < tokens.length - 1; i++) {
        const rank = this.ranks.get(`${tokens[i]} ${tokens[i + 1]}`);
        if (rank !== undefined && rank < best) { best = rank; selected = i; }
      }
      if (selected < 0) break;
      tokens.splice(selected, 2, tokens[selected] + tokens[selected + 1]);
    }
    const ids = tokens.map(token => {
      const id = this.vocab.get(token);
      if (id === undefined) throw new Error(`GGUF gpt2 tokenizer cannot represent token "${token}".`);
      return id;
    });
    if (this.cache.size < 4096) this.cache.set(text, ids);
    return ids;
  }

  encodeSentencePiecePiece(piece, isStart) {
    if (!piece.length) return [];
    const normalized = (isStart && this.addSpacePrefix && !piece.startsWith('▁') ? '▁' : '') + piece.replace(/ /g, '▁');
    const symbols = [...normalized];
    // Greedy highest-score adjacent merge (standard llama.cpp / SentencePiece BPE)
    while (symbols.length > 1) {
      let bestScore = -Infinity, bestIdx = -1;
      for (let i = 0; i < symbols.length - 1; i++) {
        const merged = symbols[i] + symbols[i + 1];
        const id = this.vocab.get(merged);
        if (id !== undefined) {
          const score = this.scores ? this.scores[id] : -id;
          if (score > bestScore) { bestScore = score; bestIdx = i; }
        }
      }
      if (bestIdx < 0) break;
      symbols.splice(bestIdx, 2, symbols[bestIdx] + symbols[bestIdx + 1]);
    }
    const ids = [];
    for (const sym of symbols) {
      const id = this.vocab.get(sym);
      if (id !== undefined) {
        ids.push(id);
      } else {
        // UTF-8 byte fallback using <0xNN> tokens
        for (const b of encoder.encode(sym)) {
          const bid = this.byteTokens.get(b);
          if (bid === undefined) throw new Error(`GGUF SentencePiece tokenizer cannot represent byte 0x${b.toString(16)}.`);
          ids.push(bid);
        }
      }
    }
    return ids;
  }

  encode(text, allowSpecial = false) {
    if (typeof text !== 'string' || text.length > 65536)
      throw new Error('Prompt exceeds the 65,536-character limit.');
    const pattern = allowSpecial ? this.addedPattern : this.literalPattern;
    const pieces = pattern ? text.split(pattern) : [text];
    const result = [];
    if (this.addBos && this.bosId !== null && (!allowSpecial || !text.startsWith(this.ids.get(this.bosId)))) {
      result.push(this.bosId);
    }
    let firstText = true;
    for (const piece of pieces) {
      if (!piece) continue;
      if (allowSpecial && this.special.has(piece)) { result.push(this.special.get(piece)); continue; }
      if (this.literal.has(piece)) { result.push(this.literal.get(piece)); continue; }
      if (this.model === 'gpt2') {
        const chunks = this.individualDigits ? piece.split(/(\p{N})/u) : [piece];
        for (const chunk of chunks) {
          for (const match of chunk.matchAll(this.pattern)) {
            const encoded = [...encoder.encode(match[0])].map(byte => this.alphabet.encode.get(byte)).join('');
            result.push(...this.bpeGpt2(encoded));
          }
        }
      } else {
        result.push(...this.encodeSentencePiecePiece(piece, firstText));
      }
      firstText = false;
    }
    return result;
  }

  tokenBytes(id) {
    const token = this.ids.get(id);
    if (token === undefined) throw new Error('Model generated a token absent from its tokenizer.');
    if (this.special.has(token)) return new Uint8Array(0);
    if (this.literal.has(token)) return encoder.encode(token);
    if (this.model === 'gpt2') {
      return Uint8Array.from([...token].map(char => {
        const byte = this.alphabet.decode.get(char);
        if (byte === undefined) throw new Error('Unsupported GGUF gpt2 token encoding.');
        return byte;
      }));
    }
    if (this.byteTokenValues.has(id)) return new Uint8Array([this.byteTokenValues.get(id)]);
    return encoder.encode(token.replace(/▁/g, ' '));
  }

  decode(ids) {
    const decoder = new TextDecoder();
    return ids.map(id => decoder.decode(this.tokenBytes(id), { stream: true })).join('') + decoder.decode();
  }
}
