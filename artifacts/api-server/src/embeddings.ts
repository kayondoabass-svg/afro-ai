import OpenAI from "openai";

/**
 * Embeddings service for semantic RAG.
 *
 * Uses its OWN provider/model env vars (EMBED_PROVIDER / GEMINI_EMBED_MODEL /
 * OPENAI_EMBED_MODEL / EMBED_DIMENSIONS) so switching AI_PRIMARY_PROVIDER for
 * chat outages never silently disconnects stored vectors.
 */

type Provider = "gemini" | "openai";

function geminiEmbedModel(): string {
  return (process.env.GEMINI_EMBED_MODEL || "gemini-embedding-2").trim();
}

function openaiEmbedModel(): string {
  return (process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small").trim();
}

function embedDimensions(): number | undefined {
  const raw = Number(process.env.EMBED_DIMENSIONS);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : undefined;
}

function isUsableKey(key: string | undefined): key is string {
  const trimmed = key?.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return !lower.includes("_dummy_") && !lower.includes("dummy");
}

function geminiKey(): string | undefined {
  for (const candidate of [process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY, process.env.GEMINI_API]) {
    if (isUsableKey(candidate)) return candidate.trim();
  }
  return undefined;
}

function openAiConfiguration(): { apiKey?: string; baseURL?: string } {
  // Match ai-chat-provider.ts: only pair AI_INTEGRATIONS_OPENAI_BASE_URL with its own key.
  const integrationKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  if (isUsableKey(integrationKey)) {
    return {
      apiKey: integrationKey.trim(),
      baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL?.trim() || undefined,
    };
  }
  const directKey = process.env.OPENAI_API_KEY;
  return {
    apiKey: isUsableKey(directKey) ? directKey.trim() : undefined,
    baseURL: undefined,
  };
}

function activeProvider(): Provider | null {
  // Dedicated env var prevents chat failover from breaking RAG vector matching.
  const pinned = process.env.EMBED_PROVIDER?.trim().toLowerCase();
  if (pinned === "openai") return openAiConfiguration().apiKey ? "openai" : null;
  if (pinned === "gemini") return geminiKey() ? "gemini" : null;

  // Legacy fallback if EMBED_PROVIDER isn't set yet.
  const preferred = (process.env.AI_PRIMARY_PROVIDER || "gemini").trim().toLowerCase();
  if (preferred === "openai") {
    if (openAiConfiguration().apiKey) return "openai";
    if (geminiKey()) return "gemini";
  } else {
    if (geminiKey()) return "gemini";
    if (openAiConfiguration().apiKey) return "openai";
  }
  return null;
}

function modelTag(provider: Provider): string {
  const base = provider === "openai" ? `openai:${openaiEmbedModel()}` : `gemini:${geminiEmbedModel()}`;
  const dims = embedDimensions();
  return dims ? `${base}:${dims}` : base;
}

/** The model id whose vectors are currently being written. Returns empty string if unconfigured. */
export function activeEmbeddingModel(): string {
  const p = activeProvider();
  return p ? modelTag(p) : "";
}

export function hasEmbeddingProvider(): boolean {
  return activeProvider() !== null;
}

function makeClient(provider: Provider, timeoutMs: number): { client: OpenAI; model: string; tag: string } {
  if (provider === "openai") {
    const { apiKey, baseURL } = openAiConfiguration();
    return {
      client: new OpenAI({ apiKey, baseURL, timeout: timeoutMs, maxRetries: 1 }),
      model: openaiEmbedModel(),
      tag: modelTag("openai"),
    };
  }
  return {
    client: new OpenAI({
      apiKey: geminiKey(),
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      timeout: timeoutMs,
      maxRetries: 1,
    }),
    model: geminiEmbedModel(),
    tag: modelTag("gemini"),
  };
}

/** Embed a batch of texts and return both the vectors and the exact model tag used. */
export async function embedBatchWithModel(
  texts: string[],
  opts?: { timeoutMs?: number },
): Promise<{ vectors: number[][]; model: string }> {
  if (texts.length === 0) return { vectors: [], model: activeEmbeddingModel() };
  const provider = activeProvider();
  if (!provider) {
    throw new Error("No embedding provider configured. Set EMBED_PROVIDER plus its API key.");
  }
  const { client, model, tag } = makeClient(provider, opts?.timeoutMs ?? 20_000);
  const inputs = texts.map((t) => {
    const trimmed = t.trim();
    const safe = trimmed || " ";
    return safe.length > 8000 ? safe.slice(0, 8000) : safe;
  });

  const dims = embedDimensions();
  const payload: OpenAI.Embeddings.EmbeddingCreateParams = {
    model,
    input: inputs,
    ...(dims ? { dimensions: dims } : {}),
  };
  const res = await client.embeddings.create(payload);
  if (res.data.length !== inputs.length) {
    throw new Error(`Embedding count mismatch: expected ${inputs.length}, got ${res.data.length}.`);
  }
  const vectors = [...res.data]
    .sort((a, b) => a.index - b.index)
    .map((d) => d.embedding as number[]);

  return { vectors, model: tag };
}

/** Embed a single text with a shorter default timeout so live chat turns never hang. */
export async function embedTextWithModel(
  text: string,
  opts?: { timeoutMs?: number },
): Promise<{ vector: number[]; model: string }> {
  const { vectors, model } = await embedBatchWithModel([text], { timeoutMs: opts?.timeoutMs ?? 8_000 });
  return { vector: vectors[0], model };
}

/** Backwards-compatible wrappers */
export async function embedBatch(texts: string[]): Promise<number[][]> {
  return (await embedBatchWithModel(texts)).vectors;
}

export async function embedText(text: string): Promise<number[]> {
  return (await embedTextWithModel(text)).vector;
}

/** Cosine similarity between two equal-length vectors. Returns 0 on mismatch. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
