import { parentPort, workerData } from 'node:worker_threads';
import { KeyoEngine } from './engine.mjs';

try {
  const engine = await KeyoEngine.load(workerData.directory, workerData.options ?? {});
  parentPort.postMessage({type:'ready', info:engine.info()});
  let busy = false;
  parentPort.on('message', async request => {
    if (request.type === 'close') {
      try { engine.close?.(); } catch {}
      parentPort.postMessage({ type: 'closed' });
      return;
    }
    if (request.type !== 'generate' && request.type !== 'embed') return;
    if (busy) { parentPort.postMessage({type:'error', id:request.id, error:'Runner busy.'}); return; }
    busy = true;
    try {
      if (request.type === 'embed') {
        const inputs = Array.isArray(request.input) ? request.input : [request.input];
        const data = [];
        let totalTokens = 0;
        for (let index = 0; index < inputs.length; index++) {
          const { embedding, tokens } = engine.embed(inputs[index], () => {
            if (Atomics.load(new Int32Array(request.cancel), 0) === 1) throw new Error('Embedding cancelled.');
          });
          data.push({ object: 'embedding', index, embedding: Array.from(embedding) });
          totalTokens += tokens;
        }
        parentPort.postMessage({ type: 'embed-done', id: request.id, data, usage: { prompt_tokens: totalTokens, total_tokens: totalTokens } });
      } else {
        const prompt = request.messages ? engine.chatPrompt(request.messages, { tools: request.tools }) : request.prompt;
        for await (const event of engine.generate(prompt, {
          ...request.options, chat:!!request.messages,
          cancelled:() => Atomics.load(new Int32Array(request.cancel), 0) === 1
        })) parentPort.postMessage({...event, id:request.id});
      }
    } catch (error) {
      parentPort.postMessage({type:'error', id:request.id, error:error.message});
    } finally { busy = false; }
  });
} catch (error) {
  parentPort.postMessage({type:'load-error', error:error.message});
}
