import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../ai-chat-provider";
import {
  getIntentFewShotBlock,
  resolvePromptVersion,
  trimConversationHistoryForBudget,
} from "../chat-prompt-budget";
import { summarizeMonthlyChatAnalytics } from "../chat-analytics";

const mocks = vi.hoisted(() => ({
  embeddingsCreate: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    embeddings = { create: mocks.embeddingsCreate };
  },
}));

import {
  clearQueryEmbeddingCache,
  embedTextWithModel,
  getQueryEmbeddingCacheStats,
  normalizeEmbeddingQuery,
} from "../embeddings";

const originalEnv = { ...process.env };

beforeEach(() => {
  vi.resetAllMocks();
  clearQueryEmbeddingCache();
  process.env.EMBED_PROVIDER = "gemini";
  process.env.GEMINI_API_KEY = "test-live-gemini-key";
  process.env.GEMINI_EMBED_MODEL = "gemini-embedding-2";
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("Short-TTL query-embedding cache (LRU + model-keyed)", () => {
  it("normalizes whitespace and casing and serves cached hits without calling the provider again", async () => {
    expect(normalizeEmbeddingQuery("  How   Do I   Connect a Domain? ")).toBe("how do i connect a domain?");
    mocks.embeddingsCreate.mockResolvedValue({ data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }] });

    const first = await embedTextWithModel("How do I connect a domain?", { nowMs: 1_000 });
    const second = await embedTextWithModel("  how   do i connect a domain?  ", { nowMs: 2_000 });

    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.vector).toEqual([0.1, 0.2, 0.3]);
    expect(mocks.embeddingsCreate).toHaveBeenCalledTimes(1);
    expect(getQueryEmbeddingCacheStats().size).toBe(1);
  });

  it("keys by BOTH activeEmbeddingModel() and query so model/dimension switches never collide", async () => {
    mocks.embeddingsCreate
      .mockResolvedValueOnce({ data: [{ index: 0, embedding: [1, 0] }] })
      .mockResolvedValueOnce({ data: [{ index: 0, embedding: [0, 1] }] });

    const g1 = await embedTextWithModel("pricing plans", { nowMs: 1_000 });
    process.env.EMBED_DIMENSIONS = "768";
    const g2 = await embedTextWithModel("pricing plans", { nowMs: 2_000 });

    expect(g1.cached).toBe(false);
    expect(g2.cached).toBe(false);
    expect(g1.model).not.toBe(g2.model);
    expect(g2.vector).toEqual([0, 1]);
    expect(mocks.embeddingsCreate).toHaveBeenCalledTimes(2);
  });

  it("expires entries after TTL", async () => {
    mocks.embeddingsCreate
      .mockResolvedValueOnce({ data: [{ index: 0, embedding: [0.5] }] })
      .mockResolvedValueOnce({ data: [{ index: 0, embedding: [0.9] }] });

    await embedTextWithModel("refund policy", { nowMs: 1_000 });
    const afterTtl = await embedTextWithModel("refund policy", { nowMs: 1_000 + 25 * 60 * 1000 });

    expect(afterTtl.cached).toBe(false);
    expect(afterTtl.vector).toEqual([0.9]);
    expect(mocks.embeddingsCreate).toHaveBeenCalledTimes(2);
  });
});

describe("Graceful history trimmer & prompt versioning", () => {
  it("trims oldest complete user+assistant turn pairs only and preserves clean role alternation", () => {
    const big = "x".repeat(400); // ~100 tokens each
    const history: ChatMessage[] = [
      { role: "user", content: `turn1-u ${big}` },
      { role: "assistant", content: `turn1-a ${big}` },
      { role: "user", content: `turn2-u ${big}` },
      { role: "assistant", content: `turn2-a ${big}` },
      { role: "user", content: "latest-question" },
    ];

    // System ~25 tokens + reserved 100 = 125; budget 420 leaves ~295 tokens -> fits turn2 pair + latest, drops turn1 pair
    const res = trimConversationHistoryForBudget({
      systemContent: "Pinned system rules " + "s".repeat(80),
      history,
      maxBudgetTokens: 420,
      reservedOutputTokens: 100,
    });

    expect(res.trimmedTurns).toBe(1);
    expect(res.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(String(res.messages[0].content)).toContain("turn2-u");
    expect(String(res.messages[res.messages.length - 1].content)).toBe("latest-question");
  });

  it("never drops the latest user message even if it alone exceeds budget (letting fitJobOutput return 402)", () => {
    const history: ChatMessage[] = [
      { role: "user", content: "old-u " + "a".repeat(200) },
      { role: "assistant", content: "old-a " + "b".repeat(200) },
      { role: "user", content: "huge-latest " + "z".repeat(4000) },
    ];

    const res = trimConversationHistoryForBudget({
      systemContent: "Pinned system rules",
      history,
      maxBudgetTokens: 300,
      reservedOutputTokens: 100,
    });

    expect(res.trimmedTurns).toBe(1);
    expect(res.messages.length).toBe(1);
    expect(res.messages[0].role).toBe("user");
    expect(String(res.messages[0].content)).toContain("huge-latest");
  });

  it("gates few-shot examples strictly to GENERAL_CHAT / WORKSPACE_QA and tracks promptVersion in analytics", () => {
    expect(getIntentFewShotBlock("APP_OR_WEBSITE")).toBe("");
    expect(getIntentFewShotBlock("DOCUMENT_GEN")).toBe("");
    expect(getIntentFewShotBlock("GENERAL_CHAT")).toContain("CALIBRATION EXAMPLES");
    expect(getIntentFewShotBlock("WORKSPACE_QA")).toContain("CALIBRATION EXAMPLES");
    expect(resolvePromptVersion(false, "APP_OR_WEBSITE")).toBe("builder-v2.1");

    const ts = new Date("2026-12-20T12:00:00Z");
    const summary = summarizeMonthlyChatAnalytics(
      [
        {
          userId: "u1",
          conversationId: 88,
          kind: "completed",
          model: "gemini-2.5-flash",
          detail: null,
          promptExcerpt: "Build a site",
          metadata: { versionSaved: true, promptVersion: "builder-v2.1", trimmedTurns: 2 },
          createdAt: ts,
        },
        {
          userId: "u1",
          conversationId: 88,
          kind: "user_feedback_up",
          model: null,
          detail: null,
          promptExcerpt: null,
          metadata: null,
          createdAt: ts,
        },
      ],
      "2026-12",
    );
    expect(summary.promptVersions["builder-v2.1"]).toEqual({ runs: 1, up: 1, down: 0, trimmedTurns: 2 });
  });
});
