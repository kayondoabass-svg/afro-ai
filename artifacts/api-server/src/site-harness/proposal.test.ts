// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStarter, starters } from "@shared/site-harness/catalog";
import { renderSite } from "@shared/site-harness/render";
const state = vi.hoisted(() => ({ revision: "r1", json: "", response: "", fail: false, loads: 0, change: false }));
vi.mock("./service", () => ({
  loadTemplateSite: async () => ({ projectId: 7, conversationId: 31, revision: state.change && ++state.loads > 1 ? "r2" : state.revision, manifestJson: state.json }),
  resolveResources: vi.fn(async () => ({})),
}));
vi.mock("../ai-chat-provider", () => ({ aiChatComplete: vi.fn(async () => {
  if (state.fail) throw new Error("Provider unavailable");
  return { text: state.response, model: "fixture", promptTokens: 30, completionTokens: 50 };
}) }));
vi.mock("../project-workbench/job-budget", () => ({
  reserveJob: vi.fn(async () => ({ id: "fixture-job" })),
  dispatchJobCall: vi.fn(async () => ({ outputLimit: 6000 })),
  recordJobUsage: vi.fn(async () => {}), finishJob: vi.fn(async () => {}),
}));
vi.mock("../replit_integrations/quota", () => ({ recordAiUsage: vi.fn(async () => {}) }));
import { proposeTemplateSuggestion, validateTemplateSuggestion } from "./proposal";
import { aiChatComplete } from "../ai-chat-provider";
import { finishJob } from "../project-workbench/job-budget";
const m = createStarter("restaurant", "Harbor");
describe("reviewed, revision-bound structured suggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks(); state.revision = "r1"; state.json = JSON.stringify(m);
    state.response = JSON.stringify({ ...m, headline: "Fresh cooking" }); state.fail = false; state.loads = 0; state.change = false;
  });
  it("returns only a validated proposal tied to the same saved source and makes one explicit call", async () => {
    expect(await proposeTemplateSuggestion("owner", 31, "Improve the headline", "r1", "starter")).toMatchObject({ projectId: 7, conversationId: 31, expectedRevision: "r1" });
    expect(aiChatComplete).toHaveBeenCalledTimes(1);
    expect(aiChatComplete).toHaveBeenCalledWith(expect.objectContaining({ noAmbiguousRetry: true }));
    expect(finishJob).toHaveBeenCalledWith(expect.anything(), true);
  });
  it("rejects stale revisions before calling a provider", async () => {
    await expect(proposeTemplateSuggestion("owner", 31, "Improve headline", "old", "starter")).rejects.toMatchObject({ status: 409 });
    expect(aiChatComplete).not.toHaveBeenCalled();
  });
  it("rejects a response if the source changed during generation", async () => {
    state.change = true;
    await expect(proposeTemplateSuggestion("owner", 31, "Improve headline", "r1", "starter")).rejects.toMatchObject({ status: 409 });
    expect(finishJob).toHaveBeenCalledWith(expect.anything(), false);
  });
  it.each([
    "{not json}", "{}", JSON.stringify({ ...m, template: "portfolio" }),
    JSON.stringify({ ...m, formId: 999 }), JSON.stringify({ ...m, images: [{ id: "foreign", alt: "Foreign asset" }] }),
    JSON.stringify({ ...m, scripts: ["malicious"] }),
  ])("rejects incompatible or integration-changing output without saving: %s", raw => {
    expect(() => validateTemplateSuggestion(raw, m)).toThrow();
  });
  it("does not retry provider failure or modify the saved document", async () => {
    state.fail = true;
    await expect(proposeTemplateSuggestion("owner", 31, "Improve headline", "r1", "starter")).rejects.toThrow("Provider unavailable");
    expect(aiChatComplete).toHaveBeenCalledTimes(1);
    expect(state.json).toBe(JSON.stringify(m));
    expect(finishJob).toHaveBeenCalledWith(expect.anything(), false);
  });
  it.each(starters)("renders existing starter $id with providers and external fonts unavailable", starter => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Providers blocked"));
    try {
      const html = renderSite(createStarter(starter.id, "Client"));
      expect(html).toContain("<main");
      expect(html).not.toMatch(/<script|fonts\.googleapis|fonts\.gstatic/);
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });
});
