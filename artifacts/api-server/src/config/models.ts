import type { UserTier } from "../ai-chat-provider";

export type ModelRole =
  | "agent_1"
  | "agent_2"
  | "agent_3"
  | "intent_classifier"
  | "embedding"
  | "image"
  | "video"
  | "audio_stt"
  | "audio_tts";

export interface RetiredModelNotice {
  retiredOn: string;
  replacement: string;
  note: string;
}

/**
 * Known retired Google / OpenAI model IDs so accidental env overrides fail loudly
 * in startup logs and scripts/smoke-ai.ts instead of silently hitting 404s.
 */
export const RETIRED_MODEL_IDS: Record<string, RetiredModelNotice> = {
  "gemini-2.0-flash": {
    retiredOn: "2026-03-03",
    replacement: "gemini-2.5-flash-lite",
    note: "Retired for new keys; use gemini-2.5-flash-lite.",
  },
  "gpt-4.1-nano": {
    retiredOn: "2026-12-21",
    replacement: "gpt-5.4-nano",
    note: "Unavailable on active OpenAI API key; use gpt-5.4-nano.",
  },
  "gpt-image-1": {
    retiredOn: "2026-12-21",
    replacement: "gpt-image-2",
    note: "Unavailable on active OpenAI API key; use gpt-image-2.",
  },
  "imagen-3.0-generate-002": {
    retiredOn: "2026-08-17",
    replacement: "gemini-2.5-flash-image",
    note: "No longer served on Gemini :predict; use gemini-2.5-flash-image via :generateContent.",
  },
  "veo-2.0-generate-001": {
    retiredOn: "2026-12-21",
    replacement: "configure VEO_MODEL when an active video model is available",
    note: "Unavailable on active Gemini API key; video generation requires an explicitly configured live VEO_MODEL.",
  },
  "imagen-4.0-generate-001": {
    retiredOn: "2026-08-17",
    replacement: "gemini-nano-banana-2.1",
    note: "Shut down on Gemini API Aug 17, 2026. Note: gemini-nano-banana-2.1 uses generateContent instead of :predict.",
  },
  "imagen-4.0-fast-generate-001": {
    retiredOn: "2026-08-17",
    replacement: "gemini-nano-banana-2.1",
    note: "Shut down on Gemini API Aug 17, 2026.",
  },
  "imagen-4.0-ultra-generate-001": {
    retiredOn: "2026-08-17",
    replacement: "gemini-nano-banana-2.1",
    note: "Shut down on Gemini API Aug 17, 2026.",
  },
  "veo-3.0-generate-001": {
    retiredOn: "2026-06-30",
    replacement: "gemini-omni-1.2-flash",
    note: "Shut down June 30, 2026.",
  },
  "veo-3.0-fast-generate-001": {
    retiredOn: "2026-06-30",
    replacement: "gemini-omni-1.2-flash",
    note: "Shut down June 30, 2026.",
  },
  "veo-3.1-generate-preview": {
    retiredOn: "2026-10-22",
    replacement: "gemini-omni-1.2-flash",
    note: "Preview shut down Oct 22, 2026.",
  },
  "veo-3.1-fast-generate-preview": {
    retiredOn: "2026-10-22",
    replacement: "gemini-omni-1.2-flash",
    note: "Preview shut down Oct 22, 2026.",
  },
  "veo-3.1-ultra-generate-preview": {
    retiredOn: "2026-10-22",
    replacement: "gemini-omni-1.2-flash",
    note: "Preview shut down Oct 22, 2026.",
  },
  "gemini-omni-1.1-flash": {
    retiredOn: "2026-12-10",
    replacement: "gemini-omni-1.2-flash",
    note: "Superseded by gemini-omni-1.2-flash.",
  },
};

export const GEMINI_CHAT_MODELS_BY_TIER: Record<UserTier, string> = {
  starter: "gemini-2.5-flash-lite",
  pro: "gemini-2.5-flash",
  business: "gemini-2.5-pro",
  payg: "gemini-2.5-pro",
};

export const OPENAI_CHAT_FALLBACKS_BY_TIER: Record<UserTier, string> = {
  starter: "gpt-5.4-nano",
  pro: "gpt-4.1-mini",
  business: "gpt-4.1",
  payg: "gpt-4.1",
};

export const MAX_OUTPUT_TOKENS_BY_TIER_CONFIG: Record<UserTier, number> = {
  starter: 8_000,
  pro: 16_000,
  business: 32_000,
  payg: 64_000,
};

export function getEmbeddingModelDefaults(): {
  provider: string;
  geminiModel: string;
  openaiModel: string;
  dimensions?: number;
} {
  const rawDims = Number(process.env.EMBED_DIMENSIONS);
  return {
    provider: (process.env.EMBED_PROVIDER || process.env.AI_PRIMARY_PROVIDER || "gemini").trim().toLowerCase(),
    geminiModel: (process.env.GEMINI_EMBED_MODEL || "gemini-embedding-2").trim(),
    openaiModel: (process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small").trim(),
    dimensions: Number.isSafeInteger(rawDims) && rawDims > 0 ? rawDims : undefined,
  };
}

export function getImageModelConfig(): {
  primary: string;
  openaiFallback: string;
  apiMode: "generateContent" | "predict";
} {
  const primary = (process.env.IMAGEN_MODEL || "gemini-2.5-flash-image").trim();
  return {
    primary,
    openaiFallback: (process.env.OPENAI_IMAGE_MODEL || "gpt-image-2").trim(),
    apiMode: /^imagen-/i.test(primary) ? "predict" : "generateContent",
  };
}

export function getVideoModelConfig(): {
  primary: string;
  available: boolean;
  apiMode: "predictLongRunning";
} {
  const configured = (process.env.VEO_MODEL || "").trim();
  return {
    // Only mark video available when an active VEO_MODEL is explicitly configured
    // and not in RETIRED_MODEL_IDS, preventing raw 404s or silent billing attempts.
    primary: configured || "unconfigured",
    available: Boolean(configured) && !checkRetiredModel(configured),
    apiMode: "predictLongRunning",
  };
}

export function getAudioModelConfig(): { stt: string; tts: string } {
  return {
    stt: (process.env.OPENAI_STT_MODEL || "whisper-1").trim(),
    tts: (process.env.OPENAI_TTS_MODEL || "tts-1").trim(),
  };
}

export interface ResolvedModelEntry {
  role: ModelRole;
  primary: string;
  fallback?: string;
  retiredWarning?: RetiredModelNotice;
}

export function checkRetiredModel(modelId: string): RetiredModelNotice | undefined {
  return RETIRED_MODEL_IDS[modelId.trim().toLowerCase()];
}

export function getResolvedModelRegistry(): {
  primaryProvider: string;
  entries: ResolvedModelEntry[];
  retiredWarnings: Array<{ role: ModelRole; model: string; notice: RetiredModelNotice }>;
} {
  const primaryProvider = (process.env.AI_PRIMARY_PROVIDER || "gemini").trim().toLowerCase();
  const geminiOverride = process.env.GEMINI_MODEL?.trim();
  const openaiOverride = process.env.OPENAI_MODEL?.trim();
  const embed = getEmbeddingModelDefaults();
  const image = getImageModelConfig();
  const video = getVideoModelConfig();
  const audio = getAudioModelConfig();

  const entries: ResolvedModelEntry[] = [
    {
      role: "agent_1",
      primary: geminiOverride || GEMINI_CHAT_MODELS_BY_TIER.starter,
      fallback: openaiOverride || OPENAI_CHAT_FALLBACKS_BY_TIER.starter,
    },
    {
      role: "agent_2",
      primary: geminiOverride || GEMINI_CHAT_MODELS_BY_TIER.pro,
      fallback: openaiOverride || OPENAI_CHAT_FALLBACKS_BY_TIER.pro,
    },
    {
      role: "agent_3",
      primary: geminiOverride || GEMINI_CHAT_MODELS_BY_TIER.business,
      fallback: openaiOverride || OPENAI_CHAT_FALLBACKS_BY_TIER.business,
    },
    {
      role: "intent_classifier",
      primary: geminiOverride || GEMINI_CHAT_MODELS_BY_TIER.starter,
      fallback: openaiOverride || OPENAI_CHAT_FALLBACKS_BY_TIER.starter,
    },
    {
      role: "embedding",
      primary: embed.provider === "openai" ? `openai:${embed.openaiModel}` : `gemini:${embed.geminiModel}`,
      fallback: embed.provider === "openai" ? `gemini:${embed.geminiModel}` : `openai:${embed.openaiModel}`,
    },
    {
      role: "image",
      primary: image.primary,
      fallback: image.openaiFallback,
    },
    {
      role: "video",
      primary: video.primary,
    },
    {
      role: "audio_stt",
      primary: audio.stt,
    },
    {
      role: "audio_tts",
      primary: audio.tts,
    },
  ];

  const retiredWarnings: Array<{ role: ModelRole; model: string; notice: RetiredModelNotice }> = [];
  for (const entry of entries) {
    const barePrimary = entry.primary.replace(/^(?:gemini|openai):/, "");
    const notice = checkRetiredModel(barePrimary);
    if (notice) {
      entry.retiredWarning = notice;
      retiredWarnings.push({ role: entry.role, model: entry.primary, notice });
    }
  }

  return { primaryProvider, entries, retiredWarnings };
}

let loggedOnce = false;

export function logResolvedModelRegistry(): void {
  if (loggedOnce) return;
  loggedOnce = true;
  const reg = getResolvedModelRegistry();
  const compact = Object.fromEntries(reg.entries.map((e) => [e.role, e.primary]));
  console.log(`[models] Active registry (primary=${reg.primaryProvider}): ${JSON.stringify(compact)}`);
  for (const w of reg.retiredWarnings) {
    console.warn(
      `[models] WARNING: Role "${w.role}" resolves to retired model "${w.model}" (retired ${w.notice.retiredOn}). Replacement: ${w.notice.replacement}. ${w.notice.note}`,
    );
  }
}
