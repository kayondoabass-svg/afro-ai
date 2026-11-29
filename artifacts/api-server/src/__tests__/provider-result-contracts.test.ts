// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({ generate: vi.fn(), edit: vi.fn() }));
vi.mock("openai", () => ({
  default: class {
    images = provider;
  },
  toFile: vi.fn(),
}));

import { batchProcess, batchProcessWithSSE } from "../replit_integrations/batch/utils";
import { editImages, generateImageBuffer } from "../replit_integrations/image/client";

beforeEach(() => vi.clearAllMocks());

describe("image result contracts", () => {
  it.each([{}, { data: [] }, { data: [{}] }])(
    "rejects missing generated image data rather than returning an empty file: %j",
    async response => {
      provider.generate.mockResolvedValue(response);
      await expect(generateImageBuffer("test")).rejects.toThrow("returned no image data");
      expect(provider.generate).toHaveBeenCalledTimes(1);
    },
  );

  it("rejects missing edited image data", async () => {
    provider.edit.mockResolvedValue({});
    await expect(editImages([], "test")).rejects.toThrow("returned no edited image data");
    expect(provider.edit).toHaveBeenCalledTimes(1);
  });

  it("preserves valid image bytes", async () => {
    provider.generate.mockResolvedValue({ data: [{ b64_json: Buffer.from("image").toString("base64") }] });
    await expect(generateImageBuffer("test")).resolves.toEqual(Buffer.from("image"));
  });
});

describe("p-retry contracts", () => {
  const options = { retries: 2, minTimeout: 1, maxTimeout: 1 };

  it("preserves a non-retryable failure without retrying", async () => {
    const processor = vi.fn().mockRejectedValue(new Error("invalid input"));
    await expect(batchProcess(["item"], processor, options)).rejects.toThrow("invalid input");
    expect(processor).toHaveBeenCalledTimes(1);
  });

  it("still retries a rate-limit failure", async () => {
    const processor = vi.fn().mockRejectedValueOnce(new Error("429 rate limit")).mockResolvedValue("ok");
    await expect(batchProcess(["item"], processor, options)).resolves.toEqual(["ok"]);
    expect(processor).toHaveBeenCalledTimes(2);
  });

  it("reads the real error from the SSE retry context", async () => {
    const processor = vi.fn().mockRejectedValueOnce(new Error("429 rate limit")).mockResolvedValue("ok");
    const send = vi.fn();
    await expect(batchProcessWithSSE(["item"], processor, send, options)).resolves.toEqual(["ok"]);
    expect(processor).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith({ type: "complete", processed: 1, errors: 0 });
  });

  it("reports the original non-retryable SSE failure", async () => {
    const processor = vi.fn().mockRejectedValue(new Error("invalid input"));
    const send = vi.fn();
    await batchProcessWithSSE(["item"], processor, send, options);
    expect(processor).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: "progress", index: 0, error: "invalid input" });
  });
});
