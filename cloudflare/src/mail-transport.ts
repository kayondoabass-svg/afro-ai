import { signMailRelayRequest, type RelayedMail } from "../../shared/platform-session";

// MAIL_TRANSPORT="app" hands mail to the app server, which can reach your own
// mail server. Anything else keeps sending to Resend directly from here.
type MailEnv = { MAIL_TRANSPORT?: string; RESEND_API_KEY?: string; JWT_SECRET?: string; APP_URL?: string; EXPRESS_BASE_URL?: string };

export const usesAppRelay = (env: MailEnv) => env.MAIL_TRANSPORT === "app";
export const mailConfigured = (env: MailEnv) => Boolean(usesAppRelay(env) ? env.JWT_SECRET : env.RESEND_API_KEY);

export async function submitMail(env: MailEnv, mail: RelayedMail): Promise<Response> {
  if (usesAppRelay(env)) {
    const token = await signMailRelayRequest(mail, env.JWT_SECRET!);
    return fetch(new URL("/api/internal/mail-relay", env.EXPRESS_BASE_URL || env.APP_URL), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(20_000),
    });
  }
  const { replyTo, idempotencyKey, ...message } = mail;
  return fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify({ ...message, ...(replyTo ? { reply_to: replyTo } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
}
