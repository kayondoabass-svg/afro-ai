import { describe, expect, it } from "vitest";
import {
  isQuestionOrHelpTurn,
  redactAnalyticsText,
  summarizeMonthlyChatAnalytics,
} from "../chat-analytics";

describe("chat-analytics", () => {
  it("redacts credentials, emails, and phone numbers before storing analytics excerpts", () => {
    const raw = "Contact me at founder@example.com or +256 700 123 456 with sk-proj-1234567890abcdefghijklmnop";
    const redacted = redactAnalyticsText(raw, 200);
    expect(redacted).toContain("[EMAIL REDACTED]");
    expect(redacted).toContain("[PHONE REDACTED]");
    expect(redacted).toContain("[PRIVATE CREDENTIAL REDACTED]");
    expect(redacted).not.toContain("founder@example.com");
    expect(redacted).not.toContain("700 123 456");
    expect(redacted).not.toContain("sk-proj-1234567890abcdefghijklmnop");
  });

  it("classifies actual question/help turns for kb_miss and excludes build prompts", () => {
    expect(isQuestionOrHelpTurn("How do I connect my custom domain?")).toBe(true);
    expect(isQuestionOrHelpTurn("Explain how Afro Auth works")).toBe(true);
    expect(isQuestionOrHelpTurn("Build me a new salon website")).toBe(false);
    expect(isQuestionOrHelpTurn("Create a landing page for my bakery")).toBe(false);
  });

  it("computes monthly counts, rates, active users, kb misses, and downvote reasons", () => {
    const ts = new Date("2026-12-16T10:00:00.000Z");
    const report = summarizeMonthlyChatAnalytics(
      [
        { userId: "u1", conversationId: 1, kind: "completed", model: "gemini-2.5-flash", detail: null, promptExcerpt: "hi", metadata: { versionSaved: true }, createdAt: ts },
        { userId: "u2", conversationId: 2, kind: "completed", model: "gemini-2.5-flash", detail: null, promptExcerpt: "hello", metadata: { versionSaved: false }, createdAt: ts },
        { userId: "u2", conversationId: 2, kind: "provider_error", model: null, detail: "timeout", promptExcerpt: null, metadata: null, createdAt: ts },
        { userId: "u3", conversationId: 3, kind: "quota_or_budget_blocked", model: null, detail: "payg_empty", promptExcerpt: null, metadata: null, createdAt: ts },
        { userId: "u1", conversationId: 1, kind: "user_feedback_up", model: null, detail: null, promptExcerpt: null, metadata: null, createdAt: ts },
        { userId: "u2", conversationId: 2, kind: "user_feedback_down", model: null, detail: "Missed the README details", promptExcerpt: null, metadata: null, createdAt: ts },
        { userId: "u3", conversationId: 3, kind: "kb_miss", model: null, detail: null, promptExcerpt: "How do I configure USSD callbacks?", metadata: null, createdAt: ts },
      ],
      "2026-12",
    );

    expect(report.month).toBe("2026-12");
    expect(report.totalEvents).toBe(7);
    expect(report.activeUsers).toBe(3);
    expect(report.counts.completed).toBe(2);
    expect(report.models["gemini-2.5-flash"]).toBe(2);
    expect(report.rates.errorRate).toBe(0.25);
    expect(report.rates.quotaBlockRate).toBe(0.25);
    expect(report.rates.versionSaveRate).toBe(0.5);
    expect(report.rates.positiveFeedbackRate).toBe(0.5);
    expect(report.feedback).toEqual({ up: 1, down: 1 });
    expect(report.kbMisses).toHaveLength(1);
    expect(report.kbMisses[0].prompt).toBe("How do I configure USSD callbacks?");
    expect(report.downVoteReasons).toHaveLength(1);
    expect(report.downVoteReasons[0].reason).toBe("Missed the README details");
  });
});
