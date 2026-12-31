// Thin Ollama-style request and response mapping over KEYO's own engine.
// No Ollama software is used. Only the listed fields are supported.
const only = (object, fields, what) => {
  const unknown = Object.keys(object).find(key => !fields.includes(key));
  if (unknown) throw new Error(`Unsupported ${what}: ${unknown}.`);
};

export function fromOllama(route, body, context) {
  const chat = route === '/api/chat';
  only(body, ['model', 'stream', 'options', 'keep_alive', ...(chat ? ['messages', 'tools'] : ['prompt', 'system', 'raw'])], 'field');
  const options = body.options ?? {};
  if (typeof options !== 'object' || Array.isArray(options)) throw new Error('options must be an object.');
  only(options, ['temperature', 'top_k', 'top_p', 'seed', 'num_predict', 'num_ctx', 'stop', 'repeat_penalty', 'presence_penalty', 'frequency_penalty'], 'option');
  if (options.num_ctx !== undefined && !(Number.isInteger(options.num_ctx) && options.num_ctx <= context))
    throw new Error(`num_ctx exceeds this server's ${context}-token context. Restart with a larger --context preset.`);
  const { num_predict: limit, num_ctx: _context, ...sampling } = options;
  return {
    ...sampling, ...(limit === undefined ? {} : { max_tokens: limit }),
    ...(body.model === undefined ? {} : { model: body.model }),
    stream: body.stream ?? true,
    ...(chat ? { messages: body.messages, ...(body.tools ? { tools: body.tools } : {}) }
      : { prompt: body.prompt }),
  };
}

export function ollamaChunk(job, model, text, final) {
  return {
    model, created_at: new Date(job.created * 1000).toISOString(),
    ...(job.ollama === '/api/chat' ? { message: { role: 'assistant', content: text, ...(final?.toolCalls?.length ? { tool_calls: final.toolCalls.map(call => ({ function: { name: call.function.name, arguments: safeArguments(call.function.arguments) } })) } : {}) } } : { response: text }),
    done: !!final,
    ...(final ? { done_reason: final.reason, prompt_eval_count: final.usage.prompt_tokens, eval_count: final.usage.completion_tokens } : {}),
  };
}

function safeArguments(value) {
  try { return JSON.parse(value); } catch { return {}; }
}
