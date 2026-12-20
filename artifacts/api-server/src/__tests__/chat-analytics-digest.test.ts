import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  dbSelect: vi.fn(),
  sendMonthlyChatAnalyticsReport: vi.fn(),
}));

vi.mock("../db", () => ({
  pool: { query: mocks.poolQuery },
  db: { select: mocks.dbSelect },
}));

vi.mock("../mailer", () => ({
  sendMonthlyChatAnalyticsReport: mocks.sendMonthlyChatAnalyticsReport,
}));

import { getPreviousMonthKey, sendFounderMonthlyChatDigest } from "../chat-analytics-digest";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("chat-analytics-digest (monthly founder reviews email)", () => {
  it("computes the previous calendar month cleanly across year boundaries", () => {
    expect(getPreviousMonthKey(new Date("2026-01-02T00:00:00Z"))).toBe("2025-12");
    expect(getPreviousMonthKey(new Date("2026-12-20T00:00:00Z"))).toBe("2026-11");
  });

  it("skips duplicate monthly sends unless force is true", async () => {
    mocks.poolQuery
      .mockResolvedValueOnce({ rows: [] }) // ensureChatAnalyticsDigestTable
      .mockResolvedValueOnce({ rows: [{ sent_at: "2026-12-01T00:05:00.000Z" }] }); // already sent

    const skipped = await sendFounderMonthlyChatDigest("2026-11", { force: false, recipient: "founder@afroaigroup.com" });
    expect(skipped.sent).toBe(false);
    expect(skipped.skipped).toBe(true);
    expect(mocks.sendMonthlyChatAnalyticsReport).not.toHaveBeenCalled();
  });

  it("loads monthly events, sends the founder email, and records the digest run", async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [] });
    const ts = new Date("2026-11-15T12:00:00Z");
    mocks.dbSelect.mockReturnValue({
      from: () => ({
        where: async () => [
          { userId: "u1", conversationId: 10, kind: "user_feedback_up", model: null, detail: null, promptExcerpt: null, metadata: null, createdAt: ts },
          { userId: "u2", conversationId: 11, kind: "user_feedback_down", model: null, detail: "Too slow", promptExcerpt: null, metadata: null, createdAt: ts },
        ],
      }),
    });
    mocks.sendMonthlyChatAnalyticsReport.mockResolvedValueOnce(true);

    const res = await sendFounderMonthlyChatDigest("2026-11", { force: true, recipient: "founder@afroaigroup.com" });
    expect(res.sent).toBe(true);
    expect(res.recipient).toBe("founder@afroaigroup.com");
    expect(mocks.sendMonthlyChatAnalyticsReport).toHaveBeenCalledWith(
      "founder@afroaigroup.com",
      expect.objectContaining({
        month: "2026-11",
        feedback: { up: 1, down: 1 },
      }),
    );
  });
});
