// Video generation via the Gemini API.
//
// Primary model: Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash`) via the
// Gemini Interactions API (`POST /v1beta/interactions` with `background: true`).
// Legacy Veo `:predictLongRunning` is still supported if an active `veo-*`
// model is explicitly configured via `VEO_MODEL`.
//
// Duration is hard-capped at 5 seconds and gated to BUSINESS plan + above
// (see server/replit_integrations/quota.ts DAILY_REQUEST_LIMITS.video).

import { getVideoModelConfig } from "./config/models";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta";
const ALLOWED_DOWNLOAD_HOST = "generativelanguage.googleapis.com";
const MAX_DURATION_SECONDS = 5;
const POLL_INTERVAL_MS = 5_000;
const POLL_TIMEOUT_MS = 5 * 60_000; // 5 minutes

export interface VeoResult {
  videoBase64: string;
  mimeType: string;
  durationSeconds: number;
}

function key(): string | undefined {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_API;
}

export function isVeoAvailable(): boolean {
  return Boolean(key() && getVideoModelConfig().available);
}

function assertGoogleDownloadUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Video provider returned an invalid download URI.");
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== ALLOWED_DOWNLOAD_HOST) {
    throw new Error("Video provider returned an untrusted download URI.");
  }
  return parsed;
}

function extractOmniVideoPart(data: any): { data?: string; uri?: string; mime_type?: string } | undefined {
  const steps: any[] = Array.isArray(data?.steps) ? data.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const content = Array.isArray(steps[i]?.content) ? steps[i].content : [];
    const video = content.find((part: any) => part?.type === "video" || part?.mime_type?.startsWith?.("video/"));
    if (video && (video.data || video.uri)) return video;
  }
  const outputs: any[] = Array.isArray(data?.outputs) ? data.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i--) {
    const out = outputs[i];
    if ((out?.type === "video" || out?.mime_type?.startsWith?.("video/")) && (out.data || out.uri)) return out;
  }
  if (data?.output_video && (data.output_video.data || data.output_video.uri)) {
    return data.output_video;
  }
  return undefined;
}

async function waitForFileActiveIfNeeded(downloadUrl: URL, apiKey: string, signal?: AbortSignal): Promise<void> {
  const match = downloadUrl.pathname.match(/\/files\/([^/:]+)/);
  if (!match) return;
  const fileId = match[1];
  const metaUrl = `${ENDPOINT}/files/${encodeURIComponent(fileId)}`;
  const startedAt = Date.now();
  while (Date.now() - startedAt < 60_000) {
    const res = await fetch(metaUrl, { signal, headers: { "x-goog-api-key": apiKey } });
    if (!res.ok) return; // Proceed to direct download attempt if metadata check is unsupported
    const meta: any = await res.json().catch(() => ({}));
    const state = typeof meta?.state === "string" ? meta.state : meta?.state?.name;
    if (!state || state === "ACTIVE") return;
    if (state === "FAILED") throw new Error("Gemini file processing failed for generated video.");
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

async function generateVideoWithOmni(
  prompt: string,
  durationSeconds: number,
  model: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<VeoResult> {
  // Gemini Omni 1.2 Flash accepts 3s..15s; clamp 2s requests up to 3s while preserving <=5s cap.
  const omniSeconds = Math.max(3, Math.min(durationSeconds, MAX_DURATION_SECONDS));
  const createRes = await fetch(`${ENDPOINT}/interactions`, {
    signal,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model,
      input: prompt,
      background: true,
      response_format: {
        type: "video",
        aspect_ratio: "16:9",
        resolution: "720p",
        duration: `${omniSeconds}s`,
        delivery: "uri",
      },
    }),
  });
  if (!createRes.ok) {
    const txt = await createRes.text().catch(() => "");
    const err: any = new Error(`Gemini video start failed (${createRes.status}): ${txt.slice(0, 300)}`);
    err.status = createRes.status;
    throw err;
  }

  let interaction: any = await createRes.json().catch(() => ({}));
  const interactionId: string | undefined = interaction?.id;
  if (!interactionId) {
    throw new Error("Gemini video API did not return an interaction ID.");
  }

  const startedAt = Date.now();
  while (interaction?.status && interaction.status !== "completed") {
    if (interaction.status === "failed" || interaction.status === "cancelled") {
      const detail =
        interaction?.errors?.[0]?.message ||
        interaction?.error?.message ||
        `status=${interaction.status}`;
      throw new Error(`Gemini video generation failed: ${detail}`);
    }
    if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
      const timeout = new Error("Gemini video generation timed out after 5 minutes.");
      timeout.name = "TimeoutError";
      throw timeout;
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    const pollRes = await fetch(`${ENDPOINT}/interactions/${encodeURIComponent(interactionId)}`, {
      signal,
      headers: { "x-goog-api-key": apiKey },
    });
    if (!pollRes.ok) {
      const txt = await pollRes.text().catch(() => "");
      const err: any = new Error(`Gemini video poll failed (${pollRes.status}): ${txt.slice(0, 200)}`);
      err.status = pollRes.status;
      throw err;
    }
    interaction = await pollRes.json().catch(() => ({}));
  }

  const videoPart = extractOmniVideoPart(interaction);
  if (!videoPart) {
    throw new Error("Gemini video API returned no video output.");
  }

  const mimeType = videoPart.mime_type || "video/mp4";
  if (videoPart.data) {
    return {
      videoBase64: videoPart.data,
      mimeType,
      durationSeconds: omniSeconds,
    };
  }

  const downloadUrl = assertGoogleDownloadUrl(String(videoPart.uri || ""));
  await waitForFileActiveIfNeeded(downloadUrl, apiKey, signal);
  const dlRes = await fetch(downloadUrl.toString(), {
    signal,
    headers: { "x-goog-api-key": apiKey },
  });
  if (!dlRes.ok) {
    const txt = await dlRes.text().catch(() => "");
    const err: any = new Error(`Gemini video download failed (${dlRes.status}): ${txt.slice(0, 200)}`);
    err.status = dlRes.status;
    throw err;
  }
  const bytes = Buffer.from(await dlRes.arrayBuffer());
  if (!bytes.length) {
    throw new Error("Gemini video download returned empty bytes.");
  }
  return {
    videoBase64: bytes.toString("base64"),
    mimeType: dlRes.headers.get("content-type")?.split(";")[0]?.trim() || mimeType,
    durationSeconds: omniSeconds,
  };
}

async function startLegacyVeoGeneration(
  prompt: string,
  durationSeconds: number,
  model: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string> {
  const url = `${ENDPOINT}/models/${model}:predictLongRunning?key=${encodeURIComponent(apiKey)}`;
  const body = {
    instances: [{ prompt }],
    parameters: {
      aspectRatio: "16:9",
      durationSeconds,
      personGeneration: "allow_adult",
    },
  };
  const res = await fetch(url, {
    signal,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    const err: any = new Error(`Veo start failed (${res.status}): ${txt.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  const data: any = await res.json().catch(() => ({}));
  const opName: string | undefined = data?.name;
  if (!opName) throw new Error("Veo did not return an operation name.");
  return opName;
}

async function pollLegacyVeoOperation(opName: string, apiKey: string, signal?: AbortSignal): Promise<any> {
  const startedAt = Date.now();
  const url = `${ENDPOINT}/${opName}?key=${encodeURIComponent(apiKey)}`;
  while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
    const res = await fetch(url, { signal });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      const error = new Error(`Veo poll failed (${res.status}): ${txt.slice(0, 200)}`);
      Object.assign(error, { status: res.status });
      throw error;
    }
    const data: any = await res.json().catch(() => ({}));
    if (data?.done) {
      if (data?.error) {
        throw new Error(`Veo generation error: ${data.error?.message || JSON.stringify(data.error)}`);
      }
      return data?.response;
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  const timeout = new Error("Veo generation timed out after 5 minutes.");
  timeout.name = "TimeoutError";
  throw timeout;
}

export async function generateVideoWithVeo(
  prompt: string,
  opts: { durationSeconds?: number; signal?: AbortSignal } = {},
): Promise<VeoResult> {
  const duration = opts.durationSeconds === undefined ? 5 : opts.durationSeconds;
  if (!Number.isInteger(duration) || duration < 2 || duration > MAX_DURATION_SECONDS)
    throw new Error("VEO_INVALID_DURATION");
  const apiKey = key();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");

  const { primary: model, available, apiMode } = getVideoModelConfig();
  if (!available) {
    const err: any = new Error("AI video generation is temporarily unavailable while the video provider model is being upgraded.");
    err.status = 503;
    throw err;
  }

  if (apiMode === "interactions") {
    return generateVideoWithOmni(prompt, duration, model, apiKey, opts.signal);
  }

  const opName = await startLegacyVeoGeneration(prompt, duration, model, apiKey, opts.signal);
  const response = await pollLegacyVeoOperation(opName, apiKey, opts.signal);

  const sample = response?.generatedSamples?.[0] || response?.videos?.[0];
  const videoBytes: string | undefined =
    sample?.video?.bytesBase64Encoded ||
    sample?.bytesBase64Encoded ||
    response?.videoBytes;
  if (!videoBytes) {
    throw new Error("Veo returned no video bytes.");
  }
  return {
    videoBase64: videoBytes,
    mimeType: sample?.video?.mimeType || sample?.mimeType || "video/mp4",
    durationSeconds: duration,
  };
}
