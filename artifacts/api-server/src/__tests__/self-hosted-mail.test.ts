// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import net from "node:net";

const mocks = vi.hoisted(() => ({ suppressed: vi.fn(), event: vi.fn(), delivery: vi.fn() }));
vi.mock("../ses-webhook", () => ({ isSuppressed: mocks.suppressed }));
vi.mock("../resend-webhook", () => ({ handleResendEvent: mocks.event }));
vi.mock("../verification-mail-log", () => ({ recordDelivery: mocks.delivery }));
import { sendEmail } from "../email-provider";
import { relayMail } from "../mail-relay";
import { receiveMailEvent } from "../mail-events";
import { submitMail } from "../../cloudflare/src/mail-transport";
import { checkResendDelivery, DELIVERY_MESSAGES } from "../../shared/mail-delivery-status";

// A stand-in mail server on this machine. No real mail is sent.
let server: net.Server, port: number, received: string[], reply: string;
beforeAll(async () => {
  server = net.createServer(socket => {
    let data = false, body = "";
    socket.on("error", () => {});
    socket.write("220 test\r\n");
    socket.on("data", chunk => {
      if (data) {
        body += chunk;
        if (!body.endsWith("\r\n.\r\n")) return;
        data = false; received.push(body);
        if (reply === "drop") return void socket.destroy();
        return void socket.write(reply + "\r\n");
      }
      const line = String(chunk).toUpperCase();
      if (line.startsWith("DATA")) { data = true; body = ""; socket.write("354 go\r\n"); }
      else socket.write("250 ok\r\n");
    });
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  port = (server.address() as net.AddressInfo).port;
});
afterAll(() => new Promise<void>(done => { server.close(() => done()); }));
beforeEach(() => {
  vi.resetAllMocks();
  received = []; reply = "250 queued";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("EMAIL_PROVIDER", "smtp");
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  vi.stubEnv("SMTP_PORT", String(port));
  vi.stubEnv("SMTP_USER", "");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("JWT_SECRET", "isolated-test-signing-secret");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const mail = { from: "Afro AI <noreply@afroaigroup.com>", to: "person@yahoo.com", subject: "Confirm", html: "<p>Hi</p>", text: "Hi" };

it("sends through your own server with a stable ID and no delivery claim", async () => {
  const first = await sendEmail({ ...mail, idempotencyKey: "one" });
  const again = await sendEmail({ ...mail, idempotencyKey: "one" });
  expect(first).toEqual(again);
  expect(first).toMatchObject({ provider: "smtp", messageId: expect.stringMatching(/^smtp-[a-f0-9]{32}$/) });
  expect(received[0]).toContain(`Message-ID: <${first.messageId}@afroaigroup.com>`);
  await expect(checkResendDelivery(first.messageId, "key")).resolves.toMatchObject({ status: null, error: DELIVERY_MESSAGES.unsupported });
});
it.each([
  ["550 no such user", false, "EMAIL_PROVIDER_REJECTED"],
  ["451 try later", false, "EMAIL_PROVIDER_UNAVAILABLE"],
  ["drop", true, "EMAIL_OUTCOME_UNKNOWN"],
])("classifies %s so uncertain mail is never blindly repeated", async (response, uncertain, code) => {
  reply = response;
  await expect(sendEmail(mail)).rejects.toMatchObject({ uncertain, code });
});
it("knows nothing was sent when the server is down", async () => {
  vi.stubEnv("SMTP_PORT", "1");
  await expect(sendEmail(mail)).rejects.toMatchObject({ uncertain: false });
});
it("keeps customer domains on Resend until they are moved", async () => {
  await expect(sendEmail({ ...mail, from: "shop@customer.test" })).rejects.toMatchObject({ code: "EMAIL_PROVIDER_PERMISSION" });
  vi.stubEnv("RESEND_API_KEY", "mock-only");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "resend-1" })));
  await expect(sendEmail({ ...mail, from: "shop@customer.test" })).resolves.toEqual({ messageId: "resend-1", provider: "resend" });
  expect(received).toHaveLength(0);
});

it("carries sign-in service mail through the app to your server", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: URL, init: any) => {
    const result = await relayMail(JSON.parse(init.body).token);
    return Response.json(result.body, { status: result.status });
  }));
  const env = { MAIL_TRANSPORT: "app", JWT_SECRET: "isolated-test-signing-secret", APP_URL: "https://afroaigroup.com" };
  const response = await submitMail(env, { ...mail, idempotencyKey: "tenant-auth/x" });
  expect(response.status).toBe(200);
  expect((await response.json()).id).toMatch(/^smtp-/);
  expect(received).toHaveLength(1);
  expect((await submitMail({ ...env, JWT_SECRET: "wrong-secret" }, mail)).status).toBe(401);
  mocks.suppressed.mockResolvedValue(true);
  expect((await submitMail(env, mail)).status).toBe(422);
  expect(received).toHaveLength(1);
});

it("accepts bounce reports only with the secret and records them", async () => {
  const report = { event: "bounced", permanent: true, email: "Person@Yahoo.com", messageId: "<smtp-abc@afroaigroup.com>" };
  expect((await receiveMailEvent(undefined, report)).status).toBe(503);
  const secret = "s".repeat(32);
  vi.stubEnv("MAIL_EVENTS_SECRET", secret);
  expect((await receiveMailEvent("Bearer wrong", report)).status).toBe(401);
  expect((await receiveMailEvent(`Bearer ${secret}`, { ...report, event: "constructor" })).status).toBe(400);
  expect(mocks.event).not.toHaveBeenCalled();
  expect((await receiveMailEvent(`Bearer ${secret}`, report)).status).toBe(200);
  expect(mocks.event).toHaveBeenCalledWith({ type: "email.bounced", data: { email_id: "smtp-abc", to: ["person@yahoo.com"], bounce: { type: "Permanent" } } }, "your mail server");
  expect(mocks.delivery).toHaveBeenCalledWith("smtp-abc", "bounced");
});
