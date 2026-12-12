import { matvec, matmulBatch, normalizeInto, softmax, buildRopeTables, rotaryInPlace, gelu } from './math.mjs';
import { renderChatTemplate } from './chat-template.mjs';
const yieldTurn = () => new Promise(resolve => setTimeout(resolve, 0));

function integer(value, name, max = 500000) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) throw new Error(`Invalid model dimension: ${name}.`);
  return value;
}

function addInPlace(dst, src) {
  for (let i = 0; i < dst.length; i++) dst[i] += src[i];
}

// Contiguous KV cache supporting both float32 and optional symmetric 8-bit (q8_0) storage.
class LayerKVCache {
  constructor(maxContext, kvHeads, headSize, quant = 'f32') {
    this.maxContext = maxContext;
    this.kvHeads = kvHeads;
    this.headSize = headSize;
    this.kvDim = kvHeads * headSize;
    this.quant = quant;
    this.length = 0;
    if (quant === 'q8_0') {
      this.kData = new Int8Array(maxContext * this.kvDim);
      this.vData = new Int8Array(maxContext * this.kvDim);
      this.kScale = new Float32Array(maxContext * kvHeads);
      this.vScale = new Float32Array(maxContext * kvHeads);
    } else {
      this.kData = new Float32Array(maxContext * this.kvDim);
      this.vData = new Float32Array(maxContext * this.kvDim);
      this.kScale = null;
      this.vScale = null;
    }
  }
  get keys() { return Array.from({ length: this.length }, (_, i) => this.kData.subarray(i * this.kvDim, (i + 1) * this.kvDim)); }
  get values() { return Array.from({ length: this.length }, (_, i) => this.vData.subarray(i * this.kvDim, (i + 1) * this.kvDim)); }
  append(kVec, vVec) {
    const pos = this.length;
    if (pos >= this.maxContext) throw new Error('KV cache capacity exceeded.');
    const base = pos * this.kvDim;
    if (this.quant === 'q8_0') {
      const hs = this.headSize;
      for (let h = 0; h < this.kvHeads; h++) {
        const hOff = h * hs;
        let kMax = 0, vMax = 0;
        for (let d = 0; d < hs; d++) {
          const ka = Math.abs(kVec[hOff + d]); if (ka > kMax) kMax = ka;
          const va = Math.abs(vVec[hOff + d]); if (va > vMax) vMax = va;
        }
        const ks = kMax > 0 ? kMax / 127 : 0;
        const vs = vMax > 0 ? vMax / 127 : 0;
        const kInv = ks > 0 ? 1 / ks : 0;
        const vInv = vs > 0 ? 1 / vs : 0;
        this.kScale[pos * this.kvHeads + h] = ks;
        this.vScale[pos * this.kvHeads + h] = vs;
        for (let d = 0; d < hs; d++) {
          this.kData[base + hOff + d] = Math.round(kVec[hOff + d] * kInv);
          this.vData[base + hOff + d] = Math.round(vVec[hOff + d] * vInv);
        }
      }
    } else {
      this.kData.set(kVec, base);
      this.vData.set(vVec, base);
    }
    this.length = pos + 1;
  }
}

// All transformer execution is our own typed-array implementation. No model
// runner, Transformers, ONNX, Ollama, llama.cpp, vLLM or remote API is invoked.
export class KeyoEngine {
  static async load(directory, options = {}) {
    // Node I/O is an adapter, never part of the portable worker dependency graph.
    const adapter = './node-loader.mjs';
    return (await import(/* @vite-ignore */ adapter)).loadNodeEngine(directory, options);
  }
  constructor(config, tensors, tokenizer, id = 'local-model', options = {}) {
    this.config = config; this.tensors = tensors; this.tokenizer = tokenizer; this.id = id;
    this.family = config.model_type;
    if (!['gpt_neo', 'qwen2', 'llama'].includes(this.family)) throw new Error('Unsupported model architecture. This alpha implements GPT-Neo, Qwen2 and basic Llama only.');
    if (config.rope_scaling != null || (this.family !== 'qwen2' && config.sliding_window != null) || config.use_sliding_window ||
        config.attention_bias === true || config.mlp_bias === true || (config.pretraining_tp ?? 1) !== 1) throw new Error('This model uses an architecture variant not supported by this alpha.');
    this.hidden = integer(config.hidden_size, 'hidden_size', 16384);
    this.layers = integer(config.num_hidden_layers ?? config.num_layers, 'layers', 128);
    this.heads = integer(config.num_attention_heads ?? config.num_heads, 'heads', 128);
    this.kvHeads = integer(config.num_key_value_heads ?? this.heads, 'key/value heads', this.heads);
    this.vocab = integer(config.vocab_size, 'vocabulary');
    const maxPos = integer(config.max_position_embeddings, 'context');
    const contextCap = options.maxContext ?? config.max_context_override ?? 512;
    this.context = Math.min(contextCap, maxPos);
    this.kvCacheQuant = options.kvCacheQuant ?? 'f32';
    if (this.kvCacheQuant !== 'f32' && this.kvCacheQuant !== 'q8_0') {
      throw new Error('Unsupported kvCacheQuant option. Supported: f32, q8_0.');
    }
    this.headSize = this.hidden / this.heads;
    this.kvDim = this.kvHeads * this.headSize;
    this.headsPerKv = this.heads / this.kvHeads;
    if (!Number.isInteger(this.headSize) || this.heads % this.kvHeads || this.headSize % 2) throw new Error('Invalid attention head dimensions.');
    if (config.head_dim != null && config.head_dim !== this.headSize) throw new Error('Custom head dimensions are not supported.');
    this.epsilon = config.rms_norm_eps ?? config.layer_norm_epsilon ?? 1e-5;
    const rope = config.rope_parameters;
    if (rope != null && (typeof rope !== 'object' || Array.isArray(rope) ||
        (rope.rope_type ?? 'default') !== 'default' ||
        Object.keys(rope).some(key => !['rope_type','rope_theta'].includes(key))))
      throw new Error('Unsupported RoPE parameters.');
    if (rope?.rope_theta !== undefined && config.rope_theta !== undefined && rope.rope_theta !== config.rope_theta)
      throw new Error('Conflicting RoPE settings.');
    this.theta = rope?.rope_theta ?? config.rope_theta ?? 10000;
    this.ropeLayout = config.rope_layout ?? 'half';
    if (config.layer_types != null && (!Array.isArray(config.layer_types) ||
        config.layer_types.length !== this.layers || config.layer_types.some(type => type !== 'full_attention')))
      throw new Error('Unsupported per-layer attention variant.');
    if (!Number.isFinite(this.epsilon) || !(this.epsilon > 0 && this.epsilon < 1) || !Number.isFinite(this.theta) || !(this.theta > 0)) throw new Error('Invalid normalization or position settings.');
    this.eos = new Set(Array.isArray(config.eos_token_id) ? config.eos_token_id : [config.eos_token_id]);
    const neo = this.family === 'gpt_neo';
    if (neo && config.activation_function !== 'gelu_new') throw new Error('Only GPT-Neo gelu_new is supported.');
    if (!neo && config.hidden_act !== 'silu') throw new Error('Only SiLU gated MLPs are supported.');
    this.intermediate = integer(config.intermediate_size ?? this.hidden * 4, 'intermediate', 65536);
    this.embedding = this.require(neo ? 'transformer.wte.weight' : 'model.embed_tokens.weight', [this.vocab, this.hidden]);
    this.output = tensors.has('lm_head.weight') ? this.require('lm_head.weight', [this.vocab, this.hidden]) : this.embedding;
    if (!tensors.has('lm_head.weight') && config.tie_word_embeddings !== true) throw new Error('Missing untied output weights.');
    this.finalWeight = this.require(neo ? 'transformer.ln_f.weight' : 'model.norm.weight', [this.hidden]).data;
    this.finalBias = neo ? this.require('transformer.ln_f.bias', [this.hidden]).data : null;
    if (neo) {
      this.position = this.require('transformer.wpe.weight', [config.max_position_embeddings, this.hidden]);
      if (!Array.isArray(config.attention_layers) || config.attention_layers.length !== this.layers ||
          config.attention_layers.some(value => !['global', 'local'].includes(value))) throw new Error('Invalid GPT-Neo attention configuration.');
      this.window = integer(config.window_size ?? 256, 'attention window', 2048);
    }
    this.ropeTables = neo ? null : buildRopeTables(this.context, this.headSize, this.theta);
    const ggufOptionalBias = config.gguf_format === true;
    this.blocks = Array.from({length: this.layers}, (_, i) => {
      const p = neo ? `transformer.h.${i}.` : `model.layers.${i}.`;
      const attention = neo ? 'attn.attention.' : 'self_attn.';
      const linear = (name, rows, cols, bias = false) => {
        const hasBias = bias === 'optional' ? tensors.has(p + name + '.bias') : bias;
        return {
          weight: this.require(p + name + '.weight', [rows, cols]),
          bias: hasBias ? this.require(p + name + '.bias', [rows]).data : null
        };
      };
      const qkvBias = ggufOptionalBias ? 'optional' : this.family === 'qwen2';
      return {
        norm1: this.require(p + (neo ? 'ln_1.weight' : 'input_layernorm.weight'), [this.hidden]).data,
        norm2: this.require(p + (neo ? 'ln_2.weight' : 'post_attention_layernorm.weight'), [this.hidden]).data,
        bias1: neo ? this.require(p + 'ln_1.bias', [this.hidden]).data : null,
        bias2: neo ? this.require(p + 'ln_2.bias', [this.hidden]).data : null,
        q: linear(attention + 'q_proj', this.hidden, this.hidden, qkvBias),
        k: linear(attention + 'k_proj', this.kvDim, this.hidden, qkvBias),
        v: linear(attention + 'v_proj', this.kvDim, this.hidden, qkvBias),
        out: linear(attention + (neo ? 'out_proj' : 'o_proj'), this.hidden, this.hidden, ggufOptionalBias ? 'optional' : neo),
        up: linear('mlp.' + (neo ? 'c_fc' : 'up_proj'), this.intermediate, this.hidden, neo),
        down: linear('mlp.' + (neo ? 'c_proj' : 'down_proj'), this.hidden, this.intermediate, neo),
        gate: neo ? null : linear('mlp.gate_proj', this.intermediate, this.hidden)
      };
    });

    // Reused scratch buffers for single-token decode (zero per-token allocations)
    this._x = new Float32Array(this.hidden);
    this._norm = new Float32Array(this.hidden);
    this._q = new Float32Array(this.hidden);
    this._k = new Float32Array(this.kvDim);
    this._v = new Float32Array(this.kvDim);
    this._attn = new Float32Array(this.hidden);
    this._proj = new Float32Array(this.hidden);
    this._up = new Float32Array(this.intermediate);
    this._gate = neo ? null : new Float32Array(this.intermediate);
    this._act = new Float32Array(this.intermediate);
    this._headAcc = new Float64Array(this.headSize);
  }
  require(name, shape) {
    const tensor = this.tensors.get(name);
    if (!tensor || tensor.shape.length !== shape.length || tensor.shape.some((value, i) => value !== shape[i])) throw new Error(`Missing or incompatible tensor: ${name}.`);
    return tensor;
  }
  cache() {
    return {
      position: 0,
      blocks: this.blocks.map(() => new LayerKVCache(this.context, this.kvHeads, this.headSize, this.kvCacheQuant))
    };
  }
  _projectInto(layer, input, out, guard) {
    const res = matvec(layer.weight, input, guard, out);
    if (res !== out) out.set(res);
    if (layer.bias) addInPlace(out, layer.bias);
    return out;
  }
  _attendSingle(qVec, history, layerIdx, outAttn) {
    const neo = this.family === 'gpt_neo';
    const seqLen = history.length;
    const first = neo && this.config.attention_layers[layerIdx] === 'local' ? Math.max(0, seqLen - this.window) : 0;
    const invScale = neo ? 1 : 1 / Math.sqrt(this.headSize);
    const hs = this.headSize;
    const kvDim = this.kvDim;
    const kData = history.kData;
    const vData = history.vData;
    const isQ8 = history.quant === 'q8_0';
    const kScale = history.kScale;
    const vScale = history.vScale;
    const acc = this._headAcc;

    // Online / streaming softmax: 1-pass over KV cache without materializing a score matrix.
    for (let head = 0; head < this.heads; head++) {
      const qBase = head * hs;
      const kvHead = Math.floor(head / this.headsPerKv);
      const kvHeadOff = kvHead * hs;
      let maxScore = -Infinity;
      let sumExp = 0;
      acc.fill(0);

      for (let t = first; t < seqLen; t++) {
        const kvBase = t * kvDim + kvHeadOff;
        let dot = 0;
        if (isQ8) {
          for (let d = 0; d < hs; d++) dot += qVec[qBase + d] * kData[kvBase + d];
          dot *= kScale[t * this.kvHeads + kvHead];
        } else {
          for (let d = 0; d < hs; d++) dot += qVec[qBase + d] * kData[kvBase + d];
        }
        const score = dot * invScale;
        if (!Number.isFinite(score)) throw new Error('Non-finite attention scores.');

        const vMul = isQ8 ? vScale[t * this.kvHeads + kvHead] : 1;
        if (score > maxScore) {
          const rescale = maxScore === -Infinity ? 0 : Math.exp(maxScore - score);
          sumExp = sumExp * rescale + 1;
          for (let d = 0; d < hs; d++) acc[d] = acc[d] * rescale + vData[kvBase + d] * vMul;
          maxScore = score;
        } else {
          const w = Math.exp(score - maxScore);
          sumExp += w;
          const wv = w * vMul;
          for (let d = 0; d < hs; d++) acc[d] += wv * vData[kvBase + d];
        }
      }
      const invSum = 1 / sumExp;
      for (let d = 0; d < hs; d++) outAttn[qBase + d] = acc[d] * invSum;
    }
  }
  forward(token, cache, guard = () => {}, output = true) {
    guard();
    if (!Number.isInteger(token) || token < 0 || token >= this.vocab || cache.position >= this.context) throw new Error('Token or context out of range.');
    const neo = this.family === 'gpt_neo';
    const position = cache.position;
    const x = this._x;
    if (this.embedding.row) x.set(this.embedding.row(token));
    else x.set(this.embedding.data.subarray(token * this.hidden, (token + 1) * this.hidden));
    if (neo) {
      const posVec = this.position.row ? this.position.row(position) :
        this.position.data.subarray(position * this.hidden, (position + 1) * this.hidden);
      addInPlace(x, posVec);
    }

    for (let layer = 0; layer < this.layers; layer++) {
      guard();
      const block = this.blocks[layer], history = cache.blocks[layer];
      normalizeInto(this._norm, x, block.norm1, block.bias1, this.epsilon, !neo);
      this._projectInto(block.q, this._norm, this._q, guard);
      this._projectInto(block.k, this._norm, this._k, guard);
      this._projectInto(block.v, this._norm, this._v, guard);
      if (!neo) {
        rotaryInPlace(this._q, position, this.headSize, this.ropeTables, this.ropeLayout);
        rotaryInPlace(this._k, position, this.headSize, this.ropeTables, this.ropeLayout);
      }
      history.append(this._k, this._v);
      this._attendSingle(this._q, history, layer, this._attn);
      this._projectInto(block.out, this._attn, this._proj, guard);
      addInPlace(x, this._proj);

      normalizeInto(this._norm, x, block.norm2, block.bias2, this.epsilon, !neo);
      this._projectInto(block.up, this._norm, this._up, guard);
      if (neo) {
        for (let i = 0; i < this.intermediate; i++) this._act[i] = gelu(this._up[i]);
      } else {
        this._projectInto(block.gate, this._norm, this._gate, guard);
        for (let i = 0; i < this.intermediate; i++) {
          const g = this._gate[i];
          this._act[i] = this._up[i] * g / (1 + Math.exp(-g));
        }
      }
      this._projectInto(block.down, this._act, this._proj, guard);
      addInPlace(x, this._proj);
    }
    cache.position++;
    if (!output) return null;
    normalizeInto(this._norm, x, this.finalWeight, this.finalBias, this.epsilon, !neo);
    return matvec(this.output, this._norm, guard);
  }

  // Phase 3: Batched prompt prefill — reads each weight matrix ONCE for all B prompt tokens.
  forwardBatch(tokens, cache, guard = () => {}, outputLastOnly = true) {
    const B = tokens.length;
    if (B === 0) return null;
    if (B === 1) return this.forward(tokens[0], cache, guard, outputLastOnly);
    if (cache.position + B > this.context) throw new Error('Token or context out of range.');
    const neo = this.family === 'gpt_neo';
    const startPos = cache.position;
    const H = this.hidden, KV = this.kvDim, I = this.intermediate;

    const X = new Float32Array(B * H);
    for (let b = 0; b < B; b++) {
      const tok = tokens[b];
      if (!Number.isInteger(tok) || tok < 0 || tok >= this.vocab) throw new Error('Token or context out of range.');
      const emb = this.embedding.row ? this.embedding.row(tok) : this.embedding.data.subarray(tok * H, (tok + 1) * H);
      X.set(emb, b * H);
      if (neo) {
        const pos = startPos + b;
        const posVec = this.position.row ? this.position.row(pos) : this.position.data.subarray(pos * H, (pos + 1) * H);
        for (let j = 0; j < H; j++) X[b * H + j] += posVec[j];
      }
    }

    const Norm = new Float32Array(B * H);
    const Q = new Float32Array(B * H);
    const K = new Float32Array(B * KV);
    const V = new Float32Array(B * KV);
    const Attn = new Float32Array(B * H);
    const Proj = new Float32Array(B * H);
    const Up = new Float32Array(B * I);
    const Gate = neo ? null : new Float32Array(B * I);
    const Act = new Float32Array(B * I);

    const projectBatch = (layer, inp, out, rows) => {
      matmulBatch(layer.weight, inp, B, guard, out);
      if (layer.bias) {
        for (let b = 0; b < B; b++) {
          const base = b * rows;
          for (let r = 0; r < rows; r++) out[base + r] += layer.bias[r];
        }
      }
    };

    for (let layer = 0; layer < this.layers; layer++) {
      guard();
      const block = this.blocks[layer], history = cache.blocks[layer];
      for (let b = 0; b < B; b++) {
        normalizeInto(Norm.subarray(b * H, (b + 1) * H), X.subarray(b * H, (b + 1) * H), block.norm1, block.bias1, this.epsilon, !neo);
      }
      projectBatch(block.q, Norm, Q, H);
      projectBatch(block.k, Norm, K, KV);
      projectBatch(block.v, Norm, V, KV);

      for (let b = 0; b < B; b++) {
        const pos = startPos + b;
        const qSlice = Q.subarray(b * H, (b + 1) * H);
        const kSlice = K.subarray(b * KV, (b + 1) * KV);
        const vSlice = V.subarray(b * KV, (b + 1) * KV);
        if (!neo) {
          rotaryInPlace(qSlice, pos, this.headSize, this.ropeTables, this.ropeLayout);
          rotaryInPlace(kSlice, pos, this.headSize, this.ropeTables, this.ropeLayout);
        }
        history.append(kSlice, vSlice);
        this._attendSingle(qSlice, history, layer, Attn.subarray(b * H, (b + 1) * H));
      }

      projectBatch(block.out, Attn, Proj, H);
      addInPlace(X, Proj);

      for (let b = 0; b < B; b++) {
        normalizeInto(Norm.subarray(b * H, (b + 1) * H), X.subarray(b * H, (b + 1) * H), block.norm2, block.bias2, this.epsilon, !neo);
      }
      projectBatch(block.up, Norm, Up, I);
      if (neo) {
        for (let i = 0; i < B * I; i++) Act[i] = gelu(Up[i]);
      } else {
        projectBatch(block.gate, Norm, Gate, I);
        for (let i = 0; i < B * I; i++) {
          const g = Gate[i];
          Act[i] = Up[i] * g / (1 + Math.exp(-g));
        }
      }
      projectBatch(block.down, Act, Proj, H);
      addInPlace(X, Proj);
    }

    cache.position += B;
    if (!outputLastOnly) {
      const allNorm = new Float32Array(B * H);
      for (let b = 0; b < B; b++) {
        normalizeInto(allNorm.subarray(b * H, (b + 1) * H), X.subarray(b * H, (b + 1) * H), this.finalWeight, this.finalBias, this.epsilon, !neo);
      }
      return matmulBatch(this.output, allNorm, B, guard);
    }
    const lastX = X.subarray((B - 1) * H, B * H);
    normalizeInto(this._norm, lastX, this.finalWeight, this.finalBias, this.epsilon, !neo);
    return matvec(this.output, this._norm, guard);
  }

  chatPrompt(messages) {
    if (!Array.isArray(messages) || !messages.length || messages.length > 32 ||
        messages.some(m => !m || !['system','user','assistant'].includes(m.role) || typeof m.content !== 'string')) throw new Error('Invalid chat messages.');
    if (messages.some(m => [...this.tokenizer.special.keys()].some(token => m.content.includes(token)))) throw new Error('Chat content must not contain model control tokens.');
    if (typeof this.config.chat_template === 'string' && this.config.chat_template.length) {
      return renderChatTemplate(this.config.chat_template, {
        messages,
        add_generation_prompt: true,
        bos_token: this.config.bos_token ?? '',
        eos_token: this.config.eos_token ?? '',
      });
    }
    // SmolLM2's published ChatML adapter adds this system turn when absent.
    if (this.family === 'llama' && this.config.is_llama_config === true &&
        this.config.vocab_size === 49152 && this.tokenizer.special.has('<|im_start|>') &&
        messages[0].role !== 'system')
      messages = [{role:'system',content:'You are a helpful AI assistant named SmolLM, trained by Hugging Face'}, ...messages];
    if (['qwen2','llama'].includes(this.family) && this.tokenizer.special.has('<|im_start|>') && this.tokenizer.special.has('<|im_end|>'))
      return messages.map(m => `<|im_start|>${m.role}\n${m.content}<|im_end|>\n`).join('') + '<|im_start|>assistant\n';
    if (this.family === 'llama' && ['<|begin_of_text|>','<|start_header_id|>','<|end_header_id|>','<|eot_id|>'].every(t => this.tokenizer.special.has(t)))
      return '<|begin_of_text|>' + messages.map(m => `<|start_header_id|>${m.role}<|end_header_id|>\n\n${m.content}<|eot_id|>`).join('') + '<|start_header_id|>assistant<|end_header_id|>\n\n';
    throw new Error('This base model has no supported chat template. Use /v1/completions or CLI --prompt instead.');
  }
  async *generate(prompt, { maxTokens = this.tensors.storage === 'disk' ? 4 : 32,
    temperature = 0, topK = 40, seed = 1, signal,
    deadlineMs = (this.tensors.storage === 'disk' || this.tensors.storage === 'mmap') ? 300000 : 60000, chat = false, cancelled = () => false } = {}) {
    if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 128 || !Number.isFinite(temperature) ||
        temperature < 0 || temperature > 2 || !Number.isInteger(topK) || topK < 1 || topK > 100 ||
        !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid generation options.');
    const tokens = this.tokenizer.encode(prompt, chat);
    if (!tokens.length) throw new Error('Prompt is empty.');
    if (tokens.length + maxTokens > this.context) throw new Error(`Prompt and output exceed the ${this.context}-token alpha context limit.`);
    const end = Date.now() + deadlineMs;
    const guard = () => { if (signal?.aborted || cancelled()) throw new Error('Generation cancelled.'); if (Date.now() > end) throw new Error('Generation time limit exceeded.'); };
    const cache = this.cache();
    let logits;
    if (tokens.length > 1) {
      guard();
      logits = this.forwardBatch(tokens, cache, guard, true);
      await yieldTurn();
    } else {
      guard();
      logits = this.forward(tokens[0], cache, guard, true);
      await yieldTurn();
    }
    let state = seed >>> 0;
    const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
    const decoder = new TextDecoder('utf-8');
    let reason = 'length', count = 0;
    for (let i = 0; i < maxTokens; i++) {
      guard();
      let chosen = 0;
      if (logits.some(value => !Number.isFinite(value))) throw new Error('Engine produced non-finite logits.');
      if (!temperature) { for (let j = 1; j < logits.length; j++) if (logits[j] > logits[chosen]) chosen = j; }
      else {
        const candidates = Array.from(logits, (value, id) => ({value, id})).sort((a,b) => b.value - a.value).slice(0, topK);
        const probabilities = softmax(candidates.map(c => c.value / temperature));
        let draw = random(), index = 0;
        while (index < probabilities.length - 1 && (draw -= probabilities[index]) > 0) index++;
        chosen = candidates[index].id;
      }
      count++;
      if (this.eos.has(chosen)) { reason = 'stop'; break; }
      yield { type: 'token', token: chosen, text: decoder.decode(this.tokenizer.tokenBytes(chosen), {stream:true}) };
      await yieldTurn();
      if (i < maxTokens - 1) logits = this.forward(chosen, cache, guard);
    }
    const remainder = decoder.decode();
    if (remainder) yield {type:'token', text:remainder};
    yield {type:'done', finishReason:reason, usage:{prompt_tokens:tokens.length, completion_tokens:count, total_tokens:tokens.length + count}};
  }
  info() {
    const chatTemplate = typeof this.config.chat_template === 'string' && this.config.chat_template.length ? 'jinja'
      : ['qwen2','llama'].includes(this.family) && ['<|im_start|>','<|im_end|>'].every(t => this.tokenizer.special.has(t)) ? 'chatml'
      : this.family === 'llama' && ['<|begin_of_text|>','<|start_header_id|>','<|end_header_id|>','<|eot_id|>'].every(t => this.tokenizer.special.has(t)) ? 'llama3' : null;
    return { id:this.id, architecture:this.family, engine:'keyo-cpu', context_limit:this.context, chatTemplate,
      storage:this.tensors.storage ?? 'memory', checkpointBytes:this.tensors.checkpointBytes,
      cpu_kernel:this.tensors.kernel ?? 'javascript', shard_count:this.tensors.shardCount ?? 1,
      format:this.tensors.format ?? 'safetensors', rope_layout:this.ropeLayout, kv_cache:this.kvCacheQuant,
      generationTimeoutSeconds:(this.tensors.storage === 'disk' || this.tensors.storage === 'mmap') ? 300 : 60,
      tensors:this.tensors.size, parameters:[...this.tensors.values()].reduce((sum,t) =>
        sum + t.shape.reduce((a,b) => a*b,1),0) };
  }
  close() { this.tensors.close?.(); }
}
