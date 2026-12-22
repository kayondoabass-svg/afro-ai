import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateVideoWithVeo, isVeoAvailable } from "../veo";

const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;

beforeEach(() => {
  process.env = { ...originalEnv, GEMINI_API_KEY: "test-gemini-key" };
  delete process.env.VEO_MODEL;
});

afterEach(() => {
  process.env = { ...originalEnv };
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("Gemini Omni 1.2 Flash video generation (veo.ts)", () => {
  it("marks video available by default when GEMINI_API_KEY is set", () => {
    expect(isVeoAvailable()).toBe(true);
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API;
    expect(isVeoAvailable()).toBe(false);
  });

  it("submits background interaction to gemini-omni-1.2-flash and handles inline base64 output", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "v1_abc123",
        status: "completed",
        model: "gemini-omni-1.2-flash",
        steps: [
          {
            type: "model_output",
            content: [{ type: "video", mime_type: "video/mp4", data: "bXA0Ynl0ZXM=" }],
          },
        ],
      }),
    });
    globalThis.fetch = fetchMock as any;

    const result = await generateVideoWithVeo("A sunrise over Kampala", { durationSeconds: 5 });
    expect(result).toEqual({
      videoBase64: "bXA0Ynl0ZXM=",
      mimeType: "video/mp4",
      durationSeconds: 5,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(init.headers["x-goog-api-key"]).toBe("test-gemini-key");
    expect(JSON.parse(init.body)).toMatchObject({
      model: "gemini-omni-1.2-flash",
      input: "A sunrise over Kampala",
      background: true,
      response_format: { type: "video", aspect_ratio: "16:9", resolution: "720p", duration: "5s", delivery: "uri" },
    });
  });

  it("downloads URI-delivered video only from generativelanguage.googleapis.com", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "v1_uri1",
          status: "completed",
          steps: [
            {
              type: "model_output",
              content: [{
                type: "video",
                mime_type: "video/mp4",
                uri: "https://generativelanguage.googleapis.com/v1beta/files/vid123:download?alt=media",
              }],
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ state: "ACTIVE" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ "content-type": "video/mp4" }),
        arrayBuffer: async () => Buffer.from("mp4-video-bytes"),
      });
    globalThis.fetch = fetchMock as any;

    const result = await generateVideoWithVeo("Ocean waves", { durationSeconds: 4 });
    expect(result.videoBase64).toBe(Buffer.from("mp4-video-bytes").toString("base64"));
    expect(result.mimeType).toBe("video/mp4");
    expect(result.durationSeconds).toBe(4);
  });

  it("rejects untrusted non-Google download URIs", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "v1_evil",
        status: "completed",
        steps: [
          {
            type: "model_output",
            content: [{ type: "video", mime_type: "video/mp4", uri: "https://evil.example.com/payload.mp4" }],
          },
        ],
      }),
    });
    globalThis.fetch = fetchMock as any;

    await expect(generateVideoWithVeo("Test")).rejects.toThrow(/untrusted download URI/i);
  });

  it("surfaces failed interaction errors clearly", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "v1_fail",
        status: "failed",
        errors: [{ code: "SAFETY", message: "Prompt blocked by safety filter" }],
      }),
    });
    globalThis.fetch = fetchMock as any;

    await expect(generateVideoWithVeo("Test")).rejects.toThrow(/Prompt blocked by safety filter/);
  });
});
