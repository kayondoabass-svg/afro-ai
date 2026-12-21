import OpenAI from "openai";
import { getImageModelConfig } from "./config/models";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta";

export interface ImagenResult {
  b64_json: string;
  mimeType: string;
  modelUsed?: string;
}

function key(): string | undefined {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_API;
}

export function isImagenAvailable(): boolean {
  return Boolean(key());
}

export async function generateImageWithImagen(
  prompt: string,
  opts: {
    aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
    signal?: AbortSignal;
    referenceBytes?: Buffer | null;
    referenceMimeType?: string | null;
  } = {},
): Promise<ImagenResult> {
  const apiKey = key();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");

  const { primary: model, apiMode } = getImageModelConfig();
  const aspectRatio = opts.aspectRatio || "1:1";

  if (apiMode === "generateContent") {
    const url = `${ENDPOINT}/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const contentParts: Array<Record<string, unknown>> = [];
    if (opts.referenceBytes && opts.referenceMimeType) {
      contentParts.push({
        inlineData: {
          mimeType: opts.referenceMimeType,
          data: opts.referenceBytes.toString("base64"),
        },
      });
    }
    contentParts.push({ text: prompt });
    const body = {
      contents: [{ parts: contentParts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: { aspectRatio },
      },
    };
    const res = await fetch(url, {
      signal: opts.signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      const err: any = new Error(
        `Gemini image request failed (${res.status}): ${txt.slice(0, 300)}`,
      );
      err.status = res.status;
      throw err;
    }
    const data: any = await res.json().catch(() => ({}));
    const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find((p) => p?.inlineData?.data);
    if (!imgPart?.inlineData?.data) {
      throw new Error("Image model returned no image data — try a different prompt.");
    }
    return {
      b64_json: imgPart.inlineData.data,
      mimeType: imgPart.inlineData.mimeType || "image/png",
      modelUsed: model,
    };
  }

  const url = `${ENDPOINT}/models/${model}:predict?key=${encodeURIComponent(apiKey)}`;
  const body = {
    instances: [{ prompt }],
    parameters: {
      sampleCount: 1,
      aspectRatio,
    },
  };

  const res = await fetch(url, {
    signal: opts.signal,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    const err: any = new Error(
      `Imagen request failed (${res.status}): ${txt.slice(0, 300)}`,
    );
    err.status = res.status;
    throw err;
  }

  const data: any = await res.json().catch(() => ({}));
  const pred = data?.predictions?.[0];
  const b64 = pred?.bytesBase64Encoded;
  if (!b64) {
    throw new Error("Imagen returned no image data — try a different prompt.");
  }
  return { b64_json: b64, mimeType: pred.mimeType || "image/png", modelUsed: model };
}

// OpenAI fallback so that an Imagen outage / quota issue doesn't break
// image generation entirely.
export async function generateImageWithOpenAIFallback(
  prompt: string,
  size: "1024x1024" | "512x512" | "256x256" = "1024x1024",
  signal?: AbortSignal,
): Promise<ImagenResult> {
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("No OpenAI key configured for image fallback.");
  const fallbackModel = getImageModelConfig().openaiFallback;
  const client = new OpenAI({ apiKey, maxRetries: 0 });
  const response = await client.images.generate({
    model: fallbackModel,
    prompt,
    n: 1,
    size,
  }, { signal });
  const data = response.data?.[0];
  if (!data?.b64_json) {
    throw new Error("OpenAI image generation returned no data.");
  }
  return { b64_json: data.b64_json, mimeType: "image/png", modelUsed: fallbackModel };
}
