import http from 'node:http';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import os from 'node:os';
import { fromOllama, ollamaChunk } from './ollama.mjs';
import { contextPreset } from './keyofile.mjs';
import { KEYO_VERSION } from './version.mjs';

const json = (res, status, data) => {
  res.writeHead(status, {'Content-Type':'application/json', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
};
const errorJson = (message, code) => ({error:{message,type:'keyo_error',code}});
const equal = (a, b) => {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

function parseToolCalls(text) {
  const calls = [];
  const regex = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && typeof parsed.name === 'string') {
        calls.push({
          id: `call_${randomUUID().slice(0, 12)}`,
          type: 'function',
          function: {
            name: parsed.name,
            arguments: typeof parsed.arguments === 'string' ? parsed.arguments : JSON.stringify(parsed.arguments ?? {}),
          },
        });
      }
    } catch {}
  }
  return calls;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
function onlyShowFields(body, modelNames) {
  const keys = Object.keys(body);
  if (keys.some(key => !['name', 'model'].includes(key))) throw new Error('Unsupported /api/show field.');
  const model = body.model ?? body.name;
  if (typeof model !== 'string' || !modelNames.has(model)) throw new Error('Requested model is not loaded.');
}

// Token authentication is always required. The Host check additionally stops DNS
// rebinding: only loopback names and hosts the operator listed are accepted.
export function hostAllowed(header, { bind, port, allowedHosts = [] }) {
  const value = String(header ?? '').toLowerCase();
  const name = value.replace(/:\d+$/, '');
  if (allowedHosts.some(host => value === host || name === host)) return true;
  // Behind a container port mapping the published port can differ from ours.
  if (!LOOPBACK.has(bind) && bind !== '::1') return LOOPBACK.has(name);
  return value === `127.0.0.1:${port}` || value === `localhost:${port}` || (bind === '::1' && value === `[::1]:${port}`);
}

// Flatten OpenAI text-part content and the newer "developer" role.
function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return messages;
  return messages.map(message => {
    if (!message || typeof message !== 'object') return message;
    if (Object.keys(message).some(key => !['role', 'content'].includes(key)))
      throw new Error('Chat messages support role and text content only; image and provider-specific fields are not supported.');
    const content = Array.isArray(message.content) && message.content.length &&
      message.content.every(part => part?.type === 'text' && typeof part.text === 'string')
      ? message.content.map(part => part.text).join('') : message.content;
    return {...message, role: message.role === 'developer' ? 'system' : message.role, content};
  });
}

export async function startServer({directory, token, port = 4317, maxQueueSize = 16, host = '127.0.0.1',
  allowedHosts = [], context, name, system, parameters = {}}) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 256) throw new Error('An API token of 32–256 characters is required.');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port.');
  if (typeof host !== 'string' || !host) throw new Error('Invalid bind address.');
  const allowed = allowedHosts.map(value => String(value).trim().toLowerCase()).filter(Boolean);
  const options = context === undefined ? {} : {maxContext: contextPreset(context)};
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {workerData:{directory, options}});
  let info, active = null, crashed = false;
  const queue = [];

  const dispatchNext = () => {
    if (active || crashed) return;
    while (queue.length) {
      const next = queue.shift();
      if (next.res.destroyed || next.aborted) continue;
      active = next;
      worker.postMessage(next.workerPayload);
      return;
    }
  };

  try {
    info = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Model load timed out.')), 300000);
      worker.once('error', error => { clearTimeout(timeout); reject(error); });
      worker.once('exit', () => { clearTimeout(timeout); reject(new Error('Model worker exited while loading.')); });
      worker.once('message', event => {
        clearTimeout(timeout);
        event.type === 'ready' ? resolve(event.info) : reject(new Error(event.error || 'Model load failed.'));
      });
    });
  } catch (error) { await worker.terminate(); throw error; }

  if (info.context_limit > 512) {
    const needed = info.kv_cache_bytes + 512 * 1024 ** 2;
    const free = Math.min(os.freemem(), process.availableMemory?.() ?? Infinity);
    if (free < needed) {
      await worker.terminate();
      throw new Error(`Not enough free memory for a ${info.context_limit}-token context. Use --context 512.`);
    }
  }
  const modelName = name ?? info.id;
  const modelNames = new Set([modelName, info.id, `${modelName}:latest`]);
  const defaultTokens = parameters.max_tokens ?? (info.storage === 'disk' ? 4 : 32);
  const server = http.createServer(async (req, res) => {
    const address = server.address();
    if (!hostAllowed(req.headers.host, {bind: host, port: address.port, allowedHosts: allowed})) {
      json(res, 403, errorJson('Host not allowed. Add it with --allow-host.', 'HOST_DENIED')); return;
    }
    // CLI/API clients do not send Origin. Browser access is deliberately not
    // enabled until a local UI can provide a well-defined origin/CSRF policy.
    if (req.headers.origin) { json(res, 403, errorJson('Browser origins are disabled in this alpha.', 'ORIGIN_DENIED')); return; }
    if (!equal(req.headers.authorization || '', `Bearer ${token}`)) { json(res, 401, errorJson('Bearer token required.', 'UNAUTHORIZED')); return; }
    if (req.method === 'GET' && req.url === '/health') {
      json(res, crashed ? 503 : 200, {status:crashed ? 'unavailable' : 'ready', engine:info.engine ?? 'keyo-cpu', busy:!!active, queued:queue.length, model:info}); return;
    }
    if (req.method === 'GET' && req.url === '/v1/models') {
      json(res, 200, {object:'list',data:[{id:modelName,object:'model',owned_by:'local',architecture:info.architecture}]}); return;
    }
    const details = {family:info.architecture, format:info.format};
    if (req.method === 'GET' && req.url === '/api/version') { json(res, 200, {version:KEYO_VERSION}); return; }
    if (req.method === 'GET' && req.url === '/api/tags') {
      json(res, 200, {models:[{name:modelName,model:modelName,size:info.checkpointBytes,details}]}); return;
    }
    const ollama = ['/api/chat', '/api/generate'].includes(req.url) ? req.url : null;
    let chat = req.url === '/v1/chat/completions' || ollama === '/api/chat';
    const embed = req.url === '/v1/embeddings';
    const show = req.url === '/api/show';
    if (req.method !== 'POST' || (!chat && !embed && !ollama && !show && req.url !== '/v1/completions')) {
      json(res, 404, errorJson('Unknown endpoint.', 'NOT_FOUND')); return;
    }
    if (crashed) { json(res, 503, errorJson('Model worker unavailable; restart the runner.', 'UNAVAILABLE')); return; }
    if (active && queue.length >= maxQueueSize) {
      json(res, 503, errorJson('Request queue is full; retry shortly.', 'QUEUE_FULL')); return;
    }
    if (!ollama && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      json(res, 415, errorJson('Content-Type application/json required.', 'CONTENT_TYPE')); return;
    }
    let body, streamUsage = false;
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) { json(res, 413, errorJson('Request exceeds 64 KiB.', 'BODY_TOO_LARGE')); return; }
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid JSON object.');

      if (show) {
        onlyShowFields(body, modelNames);
        json(res, 200, {details, ...(system ? {system} : {}), model_info:{'general.architecture':info.architecture, 'general.context_length':info.context_limit}});
        return;
      }
      if (ollama) {
        const request = body;
        body = fromOllama(ollama, request, info.context_limit);
        // Like Ollama, /api/generate applies the chat template unless raw.
        if (ollama === '/api/generate' && !request.raw && info.chatTemplate) {
          if (typeof request.prompt !== 'string' || !request.prompt) throw new Error('A non-empty prompt is required.');
          delete body.prompt;
          body.messages = [...(request.system ? [{role:'system',content:request.system}] : []), {role:'user',content:request.prompt}];
          chat = true;
        }
      }
      if (embed) {
        const embedFields = new Set(['model', 'input', 'encoding_format']);
        if (Object.keys(body).some(k => !embedFields.has(k))) throw new Error('Unsupported embedding option.');
        if (body.model !== undefined && !modelNames.has(body.model)) throw new Error('Requested model is not loaded.');
        const validSingle = typeof body.input === 'string' && body.input.length > 0 && body.input.length <= 16384;
        const validArray = Array.isArray(body.input) && body.input.length > 0 && body.input.length <= 16 &&
          body.input.every(s => typeof s === 'string' && s.length > 0 && s.length <= 8192);
        if (!validSingle && !validArray) throw new Error('Embedding input must be a non-empty string or array of strings.');
      } else {
        if (chat) {
          body.messages = normalizeMessages(body.messages);
          if (system && Array.isArray(body.messages) && body.messages[0]?.role !== 'system')
            body.messages = [{role:'system',content:system}, ...body.messages];
          if (body.max_completion_tokens !== undefined) {
            if (body.max_tokens !== undefined) throw new Error('Use max_tokens or max_completion_tokens, not both.');
            body.max_tokens = body.max_completion_tokens; delete body.max_completion_tokens;
          }
          if (body.n !== undefined && body.n !== 1) throw new Error('Only n=1 is supported.');
          if (body.tool_choice !== undefined && !['auto', 'none'].includes(body.tool_choice))
            throw new Error('Only tool_choice auto or none is supported.');
          if (body.tool_choice === 'none') body.tools = undefined;
          delete body.n;
        }
        if (body.user !== undefined && (typeof body.user !== 'string' || body.user.length > 256))
          throw new Error('user must be a string of at most 256 characters.');
        if (body.stream_options !== undefined) {
          const streamOptions = body.stream_options;
          if (!streamOptions || typeof streamOptions !== 'object' || Array.isArray(streamOptions) ||
              Object.keys(streamOptions).some(key => key !== 'include_usage') ||
              (streamOptions.include_usage !== undefined && typeof streamOptions.include_usage !== 'boolean'))
            throw new Error('stream_options supports only a boolean include_usage field.');
          if (streamOptions.include_usage && body.stream !== true)
            throw new Error('stream_options.include_usage requires stream=true.');
          streamUsage = streamOptions.include_usage === true;
        }
        delete body.user; delete body.stream_options;
        const {context: _context, ...defaults} = parameters;
        for (const [key, value] of Object.entries(defaults)) body[key] ??= value;
        const fields = new Set([
          'model','prompt','messages','max_tokens','temperature','top_k','top_p',
          'presence_penalty','frequency_penalty','repeat_penalty','stop','seed','stream',
          ...(chat ? ['tools', 'tool_choice'] : []),
        ]);
        if (Object.keys(body).some(key => !fields.has(key))) throw new Error('Unsupported request option.');
        if (body.model !== undefined && !modelNames.has(body.model)) throw new Error('Requested model is not loaded.');
        if (body.stream !== undefined && typeof body.stream !== 'boolean') throw new Error('stream must be a boolean.');
        if (body.stop !== undefined) {
          const stops = Array.isArray(body.stop) ? body.stop : [body.stop];
          if (stops.length > 4 || stops.some(s => typeof s !== 'string' || !s.length || s.length > 64))
            throw new Error('stop must be a string or array of up to 4 non-empty strings.');
        }
        if (chat) {
          if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 32 || body.prompt !== undefined ||
              body.messages.some(m => !m || !['system','user','assistant','tool'].includes(m.role) || typeof m.content !== 'string') ||
              body.messages.reduce((sum,m) => sum + m.content.length,0) > 12000) throw new Error('Invalid messages.');
          if (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length > 16))
            throw new Error('tools must be an array of up to 16 tool definitions.');
        } else if (typeof body.prompt !== 'string' || !body.prompt.length || body.prompt.length > 16384 || body.messages !== undefined) {
          throw new Error('A bounded, non-empty string prompt is required.');
        }
        if (!Number.isInteger(body.max_tokens ?? defaultTokens) || (body.max_tokens ?? defaultTokens) < 1 || (body.max_tokens ?? defaultTokens) > 128 ||
            !Number.isFinite(body.temperature ?? 0) || (body.temperature ?? 0) < 0 || (body.temperature ?? 0) > 2 ||
            !Number.isInteger(body.top_k ?? 40) || (body.top_k ?? 40) < 1 || (body.top_k ?? 40) > 100 ||
            !Number.isFinite(body.top_p ?? 1) || (body.top_p ?? 1) <= 0 || (body.top_p ?? 1) > 1 ||
            !Number.isFinite(body.presence_penalty ?? 0) || (body.presence_penalty ?? 0) < -2 || (body.presence_penalty ?? 0) > 2 ||
            !Number.isFinite(body.frequency_penalty ?? 0) || (body.frequency_penalty ?? 0) < -2 || (body.frequency_penalty ?? 0) > 2 ||
            !Number.isFinite(body.repeat_penalty ?? 1) || (body.repeat_penalty ?? 1) < 0.5 || (body.repeat_penalty ?? 1) > 2 ||
            !Number.isInteger(body.seed ?? 1) || (body.seed ?? 1) < 0 || (body.seed ?? 1) > 0xffffffff) {
          throw new Error('Invalid generation options.');
        }
      }
    } catch (error) { json(res, 400, errorJson(error.message, 'INVALID_REQUEST')); return; }

    if (crashed) { json(res, 503, errorJson('Model worker unavailable; restart the runner.', 'UNAVAILABLE')); return; }
    if (active && queue.length >= maxQueueSize) {
      json(res, 503, errorJson('Request queue is full; retry shortly.', 'QUEUE_FULL')); return;
    }
    if (res.destroyed) return;

    const id = `keyo-${randomUUID()}`, created = Math.floor(Date.now()/1000);
    const cancel = new SharedArrayBuffer(4);
    const workerPayload = embed
      ? { type: 'embed', id, cancel, input: body.input }
      : {
          type: 'generate', id, cancel,
          ...(chat ? { messages: body.messages, tools: body.tools } : { prompt: body.prompt }),
          options: {
            maxTokens: body.max_tokens ?? defaultTokens,
            temperature: body.temperature ?? 0,
            topK: body.top_k ?? 40,
            topP: body.top_p ?? 1,
            presencePenalty: body.presence_penalty ?? 0,
            frequencyPenalty: body.frequency_penalty ?? 0,
            repeatPenalty: body.repeat_penalty ?? 1,
            stop: body.stop ?? null,
            seed: body.seed ?? 1,
          },
        };
    const job = { id, res, cancel, ollama, text: '', chat, embed, stream: body.stream === true, streamUsage,
      hasTools: Array.isArray(body.tools) && body.tools.length > 0, created, aborted: false, workerPayload };
    res.on('close', () => {
      job.aborted = true;
      if (active?.id === id) Atomics.store(new Int32Array(cancel), 0, 1);
    });
    queue.push(job);
    dispatchNext();
  });

  server.requestTimeout = 30000;
  server.headersTimeout = 5000;
  server.maxConnections = 32;

  const sendEvent = (job, data) => {
    if (job.res.destroyed) return;
    if (!job.res.headersSent) job.res.writeHead(200, {
      'Content-Type':'text/event-stream', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'
    });
    job.res.write(`data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  };

  const sendLine = (job, data) => {
    if (job.res.destroyed) return;
    if (!job.res.headersSent) job.res.writeHead(200, {
      'Content-Type':'application/x-ndjson', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'
    });
    job.res.write(JSON.stringify(data) + '\n');
  };

  worker.on('message', event => {
    const job = active;
    if (!job || event.id !== job.id) return;
    const base = {id:job.id,created:job.created,model:modelName};
    if (event.type === 'embed-done') {
      if (!job.res.destroyed) {
        json(job.res, 200, { object: 'list', data: event.data, model: modelName, usage: event.usage });
      }
      active = null;
      dispatchNext();
    } else if (event.type === 'token') {
      job.text += event.text;
      if (job.ollama) { if (job.stream && event.text) sendLine(job, ollamaChunk(job, modelName, event.text)); }
      else if (job.stream && event.text) sendEvent(job, {...base,object:job.chat ? 'chat.completion.chunk' : 'text_completion',
        choices:[{index:0,...(job.chat ? {delta:{content:event.text}} : {text:event.text}),finish_reason:null}]});
    } else if (event.type === 'done') {
      if (!job.res.destroyed) {
        const toolCalls = (job.chat && job.hasTools) ? parseToolCalls(job.text) : [];
        const finishReason = toolCalls.length ? 'tool_calls' : event.finishReason;
        if (job.ollama) {
          const final = {reason:event.finishReason, usage:event.usage, toolCalls};
          if (job.stream) { sendLine(job, ollamaChunk(job, modelName, '', final)); job.res.end(); }
          else json(job.res, 200, ollamaChunk(job, modelName, job.text, final));
        } else if (job.stream) {
          sendEvent(job, {...base,object:job.chat ? 'chat.completion.chunk' : 'text_completion',
            choices:[{index:0,...(job.chat ? {delta:{}} : {text:''}),finish_reason:finishReason}],
            ...(job.streamUsage ? {usage:event.usage} : {})});
          sendEvent(job, '[DONE]'); job.res.end();
        } else {
          const message = toolCalls.length
            ? { role: 'assistant', content: null, tool_calls: toolCalls }
            : { role: 'assistant', content: job.text };
          json(job.res, 200, {...base,object:job.chat ? 'chat.completion' : 'text_completion',
            choices:[{index:0,...(job.chat ? {message} : {text:job.text}),finish_reason:finishReason}],usage:event.usage});
        }
      }
      active = null;
      dispatchNext();
    } else if (event.type === 'error') {
      if (!job.res.destroyed) {
        if (job.res.headersSent && job.ollama) { sendLine(job, {error:event.error}); job.res.end(); }
        else if (job.res.headersSent) { sendEvent(job, errorJson(event.error, 'GENERATION_FAILED')); sendEvent(job, '[DONE]'); job.res.end(); }
        else json(job.res, 422, errorJson(event.error, 'GENERATION_FAILED'));
      }
      active = null;
      dispatchNext();
    }
  });

  const fail = () => {
    crashed = true;
    if (active && !active.res.destroyed) {
      if (!active.res.headersSent) json(active.res, 503, errorJson('Model worker failed.', 'UNAVAILABLE'));
      else active.res.end();
    }
    active = null;
    while (queue.length) {
      const q = queue.shift();
      if (!q.res.destroyed && !q.res.headersSent) json(q.res, 503, errorJson('Model worker failed.', 'UNAVAILABLE'));
    }
  };
  worker.on('error', fail); worker.on('exit', fail);
  try {
    await new Promise((resolve,reject) => { server.once('error',reject); server.listen(port,host,resolve); });
  } catch (error) { await worker.terminate(); throw error; }
  return {
    server, info, modelName, port:server.address().port,
    async close() {
      if (active) Atomics.store(new Int32Array(active.cancel),0,1);
      while (queue.length) {
        const q = queue.shift();
        q.aborted = true;
      }
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await worker.terminate(); await closed;
    }
  };
}
