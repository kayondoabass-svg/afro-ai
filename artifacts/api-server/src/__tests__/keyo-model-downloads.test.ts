// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
vi.mock("../db", () => ({ pool: { query: vi.fn() } }));
import { registerKeyoModelDownloads } from "../keyo-model-downloads";
import { breakdownCsv } from "../../client/src/components/keyo-model-breakdown";

const record = vi.fn(async () => undefined);
let server: Server, url: string;
beforeAll(async () => {
  const app = express();
  registerKeyoModelDownloads(app, { record, summary: vi.fn() as any });
  server = await new Promise<Server>(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  url = `http://127.0.0.1:${(server.address() as any).port}/api/keyo-studio/model-downloads`;
});
afterAll(() => { server.close(); });
const post = (body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "cf-ipcountry": "UG" }, body: JSON.stringify(body) });
const valid = { modelId: "smollm2-135m-instruct", channel: "web", os: "android", shareCountry: false };

describe("opt-in model download counts", () => {
  it("keeps country only when asked for", async () => {
    expect((await post(valid)).status).toBe(204);
    expect(record).toHaveBeenLastCalledWith({ modelId: valid.modelId, format: "Safetensors", channel: "web", os: "android", country: null });
    await post({ ...valid, shareCountry: true });
    expect(record).toHaveBeenLastCalledWith(expect.objectContaining({ country: "UG" }));
  });
  it("refuses local models and any extra detail", async () => {
    record.mockClear();
    for (const body of [{ ...valid, modelId: "/home/me/private.gguf" }, { ...valid, filename: "private.gguf" }, { ...valid, prompt: "hello" }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(record).not.toHaveBeenCalled();
  });
  it("exports rows with the disclaimer", () => {
    const csv = breakdownCsv({ trackingSince: "2026-12-31T00:00:00Z", total: 1, countries: [],
      rows: [{ modelId: valid.modelId, format: "Safetensors", channel: "web", os: "android", last30: 1, total: 1 }] });
    expect(csv).toContain('"smollm2-135m-instruct","Safetensors","web","android","1","1"');
    expect(csv).toContain("not total downloads, active users");
  });
});
