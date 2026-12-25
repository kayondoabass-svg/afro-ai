import { readMailRelayRequest } from "../shared/platform-session";
import { sendEmail, EmailProviderError } from "./email-provider";
import { isSuppressed } from "./ses-webhook";

/** Replies are shaped like Resend's so the sign-in service handles both the same way. */
export async function relayMail(token: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  let mail;
  try { mail = await readMailRelayRequest(String(token || ""), process.env.JWT_SECRET); }
  catch { return { status: 401, body: { name: "unauthorized" } }; }
  try {
    if (await isSuppressed(mail.to)) return { status: 422, body: { name: "suppressed_recipient" } };
    const sent = await sendEmail(mail);
    return { status: 200, body: { id: sent.messageId, provider: sent.provider } };
  } catch (error) {
    const known = error instanceof EmailProviderError ? error : null;
    const code = known?.code || "EMAIL_OUTCOME_UNKNOWN";
    console.error("[mail-relay] send failed", { code });
    // 5xx means "it may have been sent"; callers must not retry those blindly.
    const status = !known || known.uncertain ? 502 : code === "EMAIL_PROVIDER_LIMIT" ? 429 : 422;
    return { status, body: { name: code.toLowerCase() } };
  }
}
