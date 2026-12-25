// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), check: vi.fn() }));
vi.mock("../db", () => ({ pool: { query: mocks.query } }));
vi.mock("../../shared/mail-delivery-status", () => ({ checkResendDelivery: mocks.check }));
import { latestAttempt, finishAttempt, recentAttempts } from "../verification-mail-log";

const row = { token_hash: "h", user_id: "u", email: "a@example.test", status: "accepted", provider: "resend",
  message_id: "m-1", reason: null, checked_at: null, created_at: new Date() };
beforeEach(() => { vi.resetAllMocks(); mocks.query.mockResolvedValue({ rows: [{ ...row }] }); });

it("records the provider's later bounce", async () => {
  mocks.check.mockResolvedValue({ status: "bounced" });
  expect((await latestAttempt("u", row.email))?.status).toBe("bounced");
  expect(mocks.query.mock.calls[1][1]).toEqual(["h", "bounced"]);
});
it("keeps the last known state when the lookup fails", async () => {
  mocks.check.mockResolvedValue({ status: null, error: "unavailable" });
  expect((await latestAttempt("u", row.email))?.status).toBe("accepted");
});
it("never blocks sending when the log is unavailable, but founder history reports the failure", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.query.mockRejectedValue(new Error("down"));
  await expect(finishAttempt("h", { status: "accepted" })).resolves.toBeUndefined();
  await expect(latestAttempt("u", row.email)).resolves.toBeNull();
  await expect(recentAttempts("")).rejects.toThrow();
});
