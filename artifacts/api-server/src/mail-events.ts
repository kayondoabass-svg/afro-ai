import { timingSafeEqual, createHash } from "node:crypto";
import { handleResendEvent } from "./resend-webhook";
import { recordDelivery } from "./verification-mail-log";

const TYPES = { delivered: "email.delivered", bounced: "email.bounced", complained: "email.complained", delayed: "email.delivery_delayed" } as const;
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function receiveMailEvent(authorization: string | undefined, body: any): Promise<{ status: number; body: Record<string, unknown> }> {
  const secret = process.env.MAIL_EVENTS_SECRET || "";
  if (secret.length < 32) return { status: 503, body: { message: "Mail event reporting is not configured." } };
  if (!timingSafeEqual(digest(String(authorization || "")), digest(`Bearer ${secret}`))) {
    return { status: 401, body: { message: "Unauthorized" } };
  }
  const event = body?.event as keyof typeof TYPES;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  // Accept either our ID or the whole Message-ID header.
  const messageId = typeof body?.messageId === "string" ? body.messageId.replace(/^<|>$/g, "").split("@")[0] : "";
  if (!Object.hasOwn(TYPES, event) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-zA-Z0-9-]{1,80}$/.test(messageId)) {
    return { status: 400, body: { message: "event, email and messageId are required." } };
  }
  try {
    await handleResendEvent({ type: TYPES[event], data: {
      email_id: messageId, to: [email],
      // Only an explicit permanent bounce stops future mail to the address.
      bounce: { type: body.permanent === true ? "Permanent" : "Transient" },
    } }, "your mail server");
    await recordDelivery(messageId, event);
    return { status: 200, body: { ok: true } };
  } catch {
    // Non-2xx asks the mail server to report it again.
    return { status: 500, body: { message: "Could not record the event." } };
  }
}
