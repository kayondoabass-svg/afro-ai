import { afterEach, describe, expect, it } from "vitest";
import {
  checkRetiredModel,
  getEmbeddingModelDefaults,
  getImageModelConfig,
  getResolvedModelRegistry,
  getVideoModelConfig,
} from "../config/models";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("config/models central AI model registry", () => {
  it("resolves all 9 logical roles with zero retired warnings by default", () => {
    delete process.env.GEMINI_MODEL;
    delete process.env.OPENAI_MODEL;
    delete process.env.IMAGEN_MODEL;
    delete process.env.VEO_MODEL;
    const reg = getResolvedModelRegistry();
    expect(reg.entries.map((e) => e.role)).toEqual([
      "agent_1",
      "agent_2",
      "agent_3",
      "intent_classifier",
      "embedding",
      "image",
      "video",
      "audio_stt",
      "audio_tts",
    ]);
    expect(reg.retiredWarnings).toEqual([]);
  });

  it("flags retired Imagen 4 and Veo 3.0 / 3.1 preview env overrides loudly", () => {
    process.env.IMAGEN_MODEL = "imagen-4.0-generate-001";
    process.env.VEO_MODEL = "veo-3.1-fast-generate-preview";
    const reg = getResolvedModelRegistry();
    expect(reg.retiredWarnings.length).toBe(2);
    expect(reg.retiredWarnings.map((w) => w.role).sort()).toEqual(["image", "video"]);
    expect(checkRetiredModel("imagen-4.0-generate-001")?.replacement).toBe("gemini-nano-banana-2.1");
    expect(checkRetiredModel("veo-3.0-generate-001")?.replacement).toBe("gemini-omni-1.2-flash");
  });

  it("honors EMBED_PROVIDER, GEMINI_EMBED_MODEL, IMAGEN_MODEL, and VEO_MODEL env overrides", () => {
    process.env.EMBED_PROVIDER = "openai";
    process.env.OPENAI_EMBED_MODEL = "text-embedding-3-large";
    process.env.EMBED_DIMENSIONS = "1536";
    process.env.IMAGEN_MODEL = "imagen-3.0-generate-002";
    process.env.VEO_MODEL = "veo-2.0-generate-001";

    expect(getEmbeddingModelDefaults()).toEqual({
      provider: "openai",
      geminiModel: "gemini-embedding-2",
      openaiModel: "text-embedding-3-large",
      dimensions: 1536,
    });
    expect(getImageModelConfig().primary).toBe("imagen-3.0-generate-002");
    expect(getVideoModelConfig().primary).toBe("veo-2.0-generate-001");
    expect(getVideoModelConfig().available).toBe(false);
  });

  it("Task #190: uses active replacements by default and flags retired gpt-4.1-nano, gpt-image-1, imagen-3, and veo-2", () => {
    delete process.env.IMAGEN_MODEL;
    delete process.env.OPENAI_IMAGE_MODEL;
    delete process.env.VEO_MODEL;

    const img = getImageModelConfig();
    expect(img.primary).toBe("gemini-2.5-flash-image");
    expect(img.openaiFallback).toBe("gpt-image-2");
    expect(img.apiMode).toBe("generateContent");

    const vid = getVideoModelConfig();
    expect(vid.primary).toBe("gemini-omni-1.2-flash");
    expect(vid.available).toBe(true);
    expect(vid.apiMode).toBe("interactions");

    expect(checkRetiredModel("gpt-4.1-nano")?.replacement).toBe("gpt-5.4-nano");
    expect(checkRetiredModel("gpt-image-1")?.replacement).toBe("gpt-image-2");
    expect(checkRetiredModel("imagen-3.0-generate-002")?.replacement).toBe("gemini-2.5-flash-image");
    expect(checkRetiredModel("veo-2.0-generate-001")?.replacement).toBe("gemini-omni-1.2-flash");
  });
});
