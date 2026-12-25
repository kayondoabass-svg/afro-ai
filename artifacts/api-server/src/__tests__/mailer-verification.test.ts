// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isSuppressed: vi.fn(),
  sendEmail: vi.fn(),
}));
vi.mock("../ses-webhook", () => ({ isSuppressed: mocks.isSuppressed }));
vi.mock("../email-provider", () => ({ sendEmail: mocks.sendEmail }));

import { sendEmailVerification } from "../mailer";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it("escapes user-provided names and token URLs and sends with the stable request key", async () => {
  mocks.isSuppressed.mockResolvedValue(false);
  mocks.sendEmail.mockResolvedValue({ provider: "resend", messageId: "provider-message-123" });
  const verifyUrl = "https://afroaigroup.com/api/auth/verify-email?token=a&next=<script>";

  const result = await sendEmailVerification("person@example.test", {
    name: `<img src=x onerror="bad()">`,
    verifyUrl,
    idempotencyKey: "platform-verification/token-hash",
  });

  expect(result).toEqual({ status: "accepted", provider: "resend", messageId: "provider-message-123" });
  const sent = mocks.sendEmail.mock.calls[0][0];
  expect(sent.idempotencyKey).toBe("platform-verification/token-hash");
  expect(sent.html).toContain("&lt;img src=x onerror=&quot;bad()&quot;&gt;");
  expect(sent.html).toContain("&amp;next=&lt;script&gt;");
  expect(sent.html).not.toContain("<img src=x");
});

it("does not submit verification to a suppressed address", async () => {
  mocks.isSuppressed.mockResolvedValue(true);

  await expect(sendEmailVerification("person@example.test", {
    name: "Person",
    verifyUrl: "https://afroaigroup.com/api/auth/verify-email?token=private",
  })).resolves.toEqual({ status: "suppressed", reason: "SUPPRESSED_RECIPIENT" });

  expect(mocks.sendEmail).not.toHaveBeenCalled();
});

it.each([
  "person@gmail.com", "person@yahoo.com", "person@outlook.com", "person@hotmail.co.uk",
  "person@icloud.com", "person@proton.me", "first.last+tag@school.ac.ug", "info@company.africa",
])("submits verification to %s exactly as typed", async (address) => {
  mocks.isSuppressed.mockResolvedValue(false);
  mocks.sendEmail.mockResolvedValue({ provider: "resend", messageId: "m" });
  const result = await sendEmailVerification(address, { name: "Person", verifyUrl: "https://example.test/verify" });
  expect(result.status).toBe("accepted");
  expect(mocks.sendEmail.mock.calls[0][0].to).toBe(address);
});
