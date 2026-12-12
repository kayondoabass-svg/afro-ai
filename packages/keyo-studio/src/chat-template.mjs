// KEYO-owned safe Jinja-subset chat template renderer.
// No eval, no Function constructor, no prototype traversal, bounded execution.
// Supports the subset of Jinja2 used by Qwen2/2.5, Llama 3, ChatML, SmolLM2,
// Mistral and Zephyr tokenizer.chat_template strings.

const MAX_TEMPLATE_CHARS = 32768;
const MAX_OUTPUT_CHARS = 131072;
const MAX_OPS = 50000;
const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype', '__defineGetter__', '__defineSetter__']);

function tokenizeTemplate(source) {
  if (typeof source !== 'string' || source.length > MAX_TEMPLATE_CHARS)
    throw new Error('Chat template is missing or exceeds size limit.');
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const nextTag = source.indexOf('{%', i);
    const nextExpr = source.indexOf('{{', i);
    const nextComment = source.indexOf('{#', i);
    let next = -1;
    let kind = null;
    for (const [pos, k] of [[nextTag, 'tag'], [nextExpr, 'expr'], [nextComment, 'comment']]) {
      if (pos !== -1 && (next === -1 || pos < next)) { next = pos; kind = k; }
    }
    if (next === -1) {
      if (i < source.length) tokens.push({ type: 'text', value: source.slice(i) });
      break;
    }
    if (next > i) tokens.push({ type: 'text', value: source.slice(i, next) });
    const close = kind === 'tag' ? '%}' : kind === 'expr' ? '}}' : '#}';
    const end = source.indexOf(close, next + 2);
    if (end === -1) throw new Error('Unclosed template tag.');
    let raw = source.slice(next + 2, end);
    const trimLeft = raw.startsWith('-');
    const trimRight = raw.endsWith('-');
    if (trimLeft) raw = raw.slice(1);
    if (trimRight) raw = raw.slice(0, -1);
    if (trimLeft && tokens.length && tokens[tokens.length - 1].type === 'text')
      tokens[tokens.length - 1].value = tokens[tokens.length - 1].value.replace(/[ \t\r\n]+$/, '');
    if (kind !== 'comment') tokens.push({ type: kind, value: raw.trim(), trimRight });
    i = end + 2;
    if (trimRight) {
      while (i < source.length && (source[i] === ' ' || source[i] === '\t' || source[i] === '\r' || source[i] === '\n')) i++;
    }
  }
  return tokens;
}

function tokenizeExpr(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let val = '';
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < src.length) {
          i++;
          const esc = src[i];
          val += esc === 'n' ? '\n' : esc === 'r' ? '\r' : esc === 't' ? '\t' : esc === '\\' ? '\\' : esc;
        } else val += src[i];
        i++;
      }
      if (i >= src.length) throw new Error('Unterminated string literal in chat template.');
      i++;
      out.push({ type: 'str', value: val });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (i < src.length && /[0-9.]/.test(src[i])) num += src[i++];
      out.push({ type: 'num', value: Number(num) });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '//'].includes(two)) {
      out.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('()[].,:+*-/%~<>|='.includes(ch)) {
      out.push({ type: 'punc', value: ch });
      i++;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = '';
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) id += src[i++];
      if (id === 'true' || id === 'True') out.push({ type: 'bool', value: true });
      else if (id === 'false' || id === 'False') out.push({ type: 'bool', value: false });
      else if (id === 'none' || id === 'None') out.push({ type: 'none', value: null });
      else if (['and', 'or', 'not', 'in', 'is'].includes(id)) out.push({ type: 'kw', value: id });
      else out.push({ type: 'id', value: id });
      continue;
    }
    throw new Error(`Unsupported character "${ch}" in chat template expression.`);
  }
  return out;
}

function truthy(v) {
  if (v == null || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

function evalExpr(src, env, budget) {
  const toks = tokenizeExpr(src);
  let pos = 0;
  const peek = (o = 0) => toks[pos + o];
  const take = () => toks[pos++];
  const tick = () => { if (++budget.ops > MAX_OPS) throw new Error('Chat template exceeded operation limit.'); };

  function parseOr() {
    let left = parseAnd();
    while (peek()?.type === 'kw' && peek().value === 'or') {
      take();
      const right = parseAnd();
      left = truthy(left) ? left : right;
    }
    return left;
  }
  function parseAnd() {
    let left = parseNot();
    while (peek()?.type === 'kw' && peek().value === 'and') {
      take();
      const right = parseNot();
      left = truthy(left) ? right : left;
    }
    return left;
  }
  function parseNot() {
    if (peek()?.type === 'kw' && peek().value === 'not') { take(); return !truthy(parseNot()); }
    return parseCompare();
  }
  function parseCompare() {
    let left = parseConcat();
    while (peek()) {
      tick();
      const t = peek();
      if (t.type === 'op' && ['==', '!=', '<=', '>='].includes(t.value)) {
        take();
        const right = parseConcat();
        if (t.value === '==') left = left === right;
        else if (t.value === '!=') left = left !== right;
        else if (t.value === '<=') left = left <= right;
        else left = left >= right;
      } else if (t.type === 'punc' && (t.value === '<' || t.value === '>')) {
        take();
        const right = parseConcat();
        left = t.value === '<' ? left < right : left > right;
      } else if (t.type === 'kw' && t.value === 'in') {
        take();
        const right = parseConcat();
        left = typeof right === 'string' ? right.includes(String(left))
          : Array.isArray(right) ? right.includes(left)
          : (right && typeof right === 'object') ? Object.hasOwn(right, String(left)) : false;
      } else if (t.type === 'kw' && t.value === 'not' && peek(1)?.type === 'kw' && peek(1).value === 'in') {
        take(); take();
        const right = parseConcat();
        const found = typeof right === 'string' ? right.includes(String(left))
          : Array.isArray(right) ? right.includes(left)
          : (right && typeof right === 'object') ? Object.hasOwn(right, String(left)) : false;
        left = !found;
      } else if (t.type === 'kw' && t.value === 'is') {
        take();
        let neg = false;
        if (peek()?.type === 'kw' && peek().value === 'not') { take(); neg = true; }
        const testTok = take();
        let res = false;
        if (testTok?.type === 'id' && testTok.value === 'defined') res = left !== undefined;
        else if (testTok?.type === 'id' && testTok.value === 'undefined') res = left === undefined;
        else if (testTok?.type === 'none') res = left === null || left === undefined;
        else if (testTok?.type === 'id' && testTok.value === 'string') res = typeof left === 'string';
        else if (testTok?.type === 'id' && testTok.value === 'mapping') res = left !== null && typeof left === 'object' && !Array.isArray(left);
        else if (testTok?.type === 'id' && testTok.value === 'iterable') res = Array.isArray(left) || typeof left === 'string';
        else throw new Error(`Unsupported "is" test in chat template.`);
        left = neg ? !res : res;
      } else break;
    }
    return left;
  }
  function parseConcat() {
    let left = parseAdd();
    while (peek()?.type === 'punc' && peek().value === '~') {
      take();
      const right = parseAdd();
      left = `${left ?? ''}${right ?? ''}`;
    }
    return left;
  }
  function parseAdd() {
    let left = parseMul();
    while (peek()?.type === 'punc' && (peek().value === '+' || peek().value === '-')) {
      const op = take().value;
      const right = parseMul();
      if (op === '+') left = (typeof left === 'string' || typeof right === 'string') ? `${left ?? ''}${right ?? ''}` : Number(left) + Number(right);
      else left = Number(left) - Number(right);
    }
    return left;
  }
  function parseMul() {
    let left = parseUnary();
    while (peek() && ((peek().type === 'punc' && ['*', '/', '%'].includes(peek().value)) || (peek().type === 'op' && peek().value === '//'))) {
      const op = take().value;
      const right = parseUnary();
      if (op === '*') left = Number(left) * Number(right);
      else if (op === '/') left = Number(left) / Number(right);
      else if (op === '//') left = Math.floor(Number(left) / Number(right));
      else left = Number(left) % Number(right);
    }
    return left;
  }
  function parseUnary() {
    if (peek()?.type === 'punc' && peek().value === '-') { take(); return -Number(parseUnary()); }
    return parseFilter();
  }
  function parseFilter() {
    let val = parsePostfix();
    while (peek()?.type === 'punc' && peek().value === '|') {
      take();
      const nameTok = take();
      if (nameTok?.type !== 'id') throw new Error('Expected filter name in chat template.');
      let args = [];
      if (peek()?.type === 'punc' && peek().value === '(') {
        take();
        while (peek() && !(peek().type === 'punc' && peek().value === ')')) {
          args.push(parseOr());
          if (peek()?.type === 'punc' && peek().value === ',') take();
        }
        if (take()?.value !== ')') throw new Error('Unclosed filter call.');
      }
      if (nameTok.value === 'trim') val = String(val ?? '').trim();
      else if (nameTok.value === 'lower') val = String(val ?? '').toLowerCase();
      else if (nameTok.value === 'upper') val = String(val ?? '').toUpperCase();
      else if (nameTok.value === 'length') val = val?.length ?? 0;
      else if (nameTok.value === 'default') val = (val === undefined || val === null) ? (args[0] ?? '') : val;
      else if (nameTok.value === 'string') val = String(val ?? '');
      else throw new Error(`Unsupported chat template filter "${nameTok.value}".`);
    }
    return val;
  }
  function parsePostfix() {
    let val = parsePrimary();
    while (peek()) {
      tick();
      if (peek().type === 'punc' && peek().value === '.') {
        take();
        const prop = take();
        if (prop?.type !== 'id' || FORBIDDEN_PROPS.has(prop.value)) throw new Error('Invalid property access in chat template.');
        if (peek()?.type === 'punc' && peek().value === '(') {
          take();
          const args = [];
          while (peek() && !(peek().type === 'punc' && peek().value === ')')) {
            args.push(parseOr());
            if (peek()?.type === 'punc' && peek().value === ',') take();
          }
          if (take()?.value !== ')') throw new Error('Unclosed method call in chat template.');
          val = callMethod(val, prop.value, args);
        } else {
          val = (val != null && Object.hasOwn(val, prop.value)) ? val[prop.value] : undefined;
        }
      } else if (peek().type === 'punc' && peek().value === '[') {
        take();
        // Support simple slice [start:end] or index [expr]
        let start = null, isSlice = false, end = null;
        if (peek()?.type === 'punc' && peek().value === ':') {
          isSlice = true;
        } else {
          start = parseOr();
          if (peek()?.type === 'punc' && peek().value === ':') isSlice = true;
        }
        if (isSlice) {
          take(); // ':'
          if (peek() && !(peek().type === 'punc' && peek().value === ']')) end = parseOr();
          if (take()?.value !== ']') throw new Error('Unclosed slice in chat template.');
          if (Array.isArray(val) || typeof val === 'string') {
            val = val.slice(start ?? 0, end ?? undefined);
          } else val = undefined;
        } else {
          if (take()?.value !== ']') throw new Error('Unclosed index in chat template.');
          if (typeof start === 'string' && FORBIDDEN_PROPS.has(start)) throw new Error('Invalid index in chat template.');
          if (Array.isArray(val) && typeof start === 'number') {
            const idx = start < 0 ? val.length + start : start;
            val = val[idx];
          } else if (val != null && typeof val === 'object' && Object.hasOwn(val, start)) {
            val = val[start];
          } else val = undefined;
        }
      } else break;
    }
    return val;
  }
  function parsePrimary() {
    const t = take();
    if (!t) throw new Error('Unexpected end of chat template expression.');
    if (t.type === 'str' || t.type === 'num' || t.type === 'bool' || t.type === 'none') return t.value;
    if (t.type === 'id') {
      if (t.value === 'raise_exception') {
        if (take()?.value !== '(') throw new Error('Invalid raise_exception call.');
        const msg = parseOr();
        if (take()?.value !== ')') throw new Error('Unclosed raise_exception call.');
        throw new Error(String(msg));
      }
      if (t.value === 'namespace') {
        if (take()?.value !== '(') throw new Error('Invalid namespace call.');
        const ns = Object.create(null);
        while (peek() && !(peek().type === 'punc' && peek().value === ')')) {
          const k = take();
          if (k?.type !== 'id' || take()?.value !== '=') throw new Error('Invalid namespace argument.');
          ns[k.value] = parseOr();
          if (peek()?.type === 'punc' && peek().value === ',') take();
        }
        if (take()?.value !== ')') throw new Error('Unclosed namespace call.');
        return ns;
      }
      for (let i = env.length - 1; i >= 0; i--) {
        if (Object.hasOwn(env[i], t.value)) return env[i][t.value];
      }
      return undefined;
    }
    if (t.type === 'punc' && t.value === '(') {
      const inner = parseOr();
      if (take()?.value !== ')') throw new Error('Unclosed parenthesis in chat template.');
      return inner;
    }
    if (t.type === 'punc' && t.value === '[') {
      const arr = [];
      while (peek() && !(peek().type === 'punc' && peek().value === ']')) {
        arr.push(parseOr());
        if (peek()?.type === 'punc' && peek().value === ',') take();
      }
      if (take()?.value !== ']') throw new Error('Unclosed list literal in chat template.');
      return arr;
    }
    throw new Error(`Unexpected token in chat template expression.`);
  }
  return parseOr();
}

function callMethod(target, name, args) {
  if (typeof target === 'string') {
    if (name === 'strip') return target.trim();
    if (name === 'lstrip') return target.trimStart();
    if (name === 'rstrip') return target.trimEnd();
    if (name === 'lower') return target.toLowerCase();
    if (name === 'upper') return target.toUpperCase();
    if (name === 'startswith') return target.startsWith(String(args[0] ?? ''));
    if (name === 'endswith') return target.endsWith(String(args[0] ?? ''));
    if (name === 'split') return args.length ? target.split(String(args[0])) : target.trim().split(/\s+/);
  }
  if (target != null && typeof target === 'object' && !Array.isArray(target)) {
    if (name === 'get') return Object.hasOwn(target, String(args[0])) ? target[String(args[0])] : (args[1] ?? undefined);
  }
  throw new Error(`Unsupported chat template method ".${name}()".`);
}

function parseBlock(tokens, start, stopTags) {
  const nodes = [];
  let i = start;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type === 'text' || tok.type === 'expr') {
      nodes.push(tok);
      i++;
      continue;
    }
    const v = tok.value;
    if (stopTags.some(tag => v === tag || v.startsWith(tag + ' '))) {
      return { nodes, next: i, stop: tok };
    }
    if (v.startsWith('if ')) {
      const branches = [];
      let cond = v.slice(3).trim();
      let res = parseBlock(tokens, i + 1, ['elif', 'else', 'endif']);
      branches.push({ cond, body: res.nodes });
      i = res.next;
      while (res.stop && res.stop.value.startsWith('elif ')) {
        cond = res.stop.value.slice(5).trim();
        res = parseBlock(tokens, i + 1, ['elif', 'else', 'endif']);
        branches.push({ cond, body: res.nodes });
        i = res.next;
      }
      let elseBody = [];
      if (res.stop && res.stop.value === 'else') {
        res = parseBlock(tokens, i + 1, ['endif']);
        elseBody = res.nodes;
        i = res.next;
      }
      if (!res.stop || res.stop.value !== 'endif') throw new Error('Unclosed {% if %} block in chat template.');
      nodes.push({ type: 'if', branches, elseBody });
      i++;
      continue;
    }
    if (v.startsWith('for ')) {
      const m = /^for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(.+)$/.exec(v);
      if (!m) throw new Error('Unsupported {% for %} syntax in chat template.');
      const res = parseBlock(tokens, i + 1, ['endfor']);
      if (!res.stop || res.stop.value !== 'endfor') throw new Error('Unclosed {% for %} block in chat template.');
      nodes.push({ type: 'for', varName: m[1], iterExpr: m[2].trim(), body: res.nodes });
      i = res.next + 1;
      continue;
    }
    if (v.startsWith('set ')) {
      const m = /^set\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\s*=\s*(.+)$/.exec(v);
      if (!m) throw new Error('Unsupported {% set %} syntax in chat template.');
      nodes.push({ type: 'set', target: m[1], expr: m[2].trim() });
      i++;
      continue;
    }
    throw new Error(`Unsupported chat template tag "{% ${v} %}".`);
  }
  return { nodes, next: i, stop: null };
}

export function renderChatTemplate(template, context) {
  const tokens = tokenizeTemplate(template);
  const { nodes, stop } = parseBlock(tokens, 0, []);
  if (stop) throw new Error(`Unexpected tag "{% ${stop.value} %}" in chat template.`);
  const env = [Object.assign(Object.create(null), context)];
  const budget = { ops: 0 };
  let out = '';

  function exec(list) {
    for (const node of list) {
      if (++budget.ops > MAX_OPS) throw new Error('Chat template exceeded operation limit.');
      if (node.type === 'text') {
        out += node.value;
        if (out.length > MAX_OUTPUT_CHARS) throw new Error('Rendered chat prompt exceeds size limit.');
      } else if (node.type === 'expr') {
        const val = evalExpr(node.value, env, budget);
        if (val !== undefined && val !== null) out += String(val);
        if (out.length > MAX_OUTPUT_CHARS) throw new Error('Rendered chat prompt exceeds size limit.');
      } else if (node.type === 'if') {
        let matched = false;
        for (const br of node.branches) {
          if (truthy(evalExpr(br.cond, env, budget))) {
            exec(br.body);
            matched = true;
            break;
          }
        }
        if (!matched) exec(node.elseBody);
      } else if (node.type === 'for') {
        const iter = evalExpr(node.iterExpr, env, budget);
        if (!Array.isArray(iter)) continue;
        const scope = Object.create(null);
        env.push(scope);
        for (let idx = 0; idx < iter.length; idx++) {
          scope[node.varName] = iter[idx];
          scope.loop = { index0: idx, index: idx + 1, first: idx === 0, last: idx === iter.length - 1, length: iter.length };
          exec(node.body);
        }
        env.pop();
      } else if (node.type === 'set') {
        const val = evalExpr(node.expr, env, budget);
        if (node.target.includes('.')) {
          const [objName, prop] = node.target.split('.');
          if (FORBIDDEN_PROPS.has(prop)) throw new Error('Invalid assignment in chat template.');
          for (let j = env.length - 1; j >= 0; j--) {
            if (Object.hasOwn(env[j], objName)) { env[j][objName][prop] = val; break; }
          }
        } else {
          env[env.length - 1][node.target] = val;
        }
      }
    }
  }

  exec(nodes);
  return out;
}
