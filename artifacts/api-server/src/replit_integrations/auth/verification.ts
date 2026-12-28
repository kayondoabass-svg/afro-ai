import crypto from "crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { emailLimitKey } from "../../../shared/email-limit-key";
import { db } from "../../db";
import { users, emailVerificationTokens } from "@shared/models/auth";
import { sendEmailVerification, sendWelcomeEmail } from "../../mailer";
import { startAttempt, finishAttempt, type MailState } from "../../verification-mail-log";

export class VerificationSendError extends Error {
  constructor(public status: MailState) { super("Verification email delivery failed."); }
}

const firstSendDone = new Set<string>();
/**
 * Makes sure an unconfirmed account gets its first email, however long ago it
 * was created. The database claim keeps it to one; the set only skips repeat work.
 */
export function ensureFirstVerification(userId: string, email: string, name: string, origin: string): void {
  const key = `${userId}:${email}`;
  if (firstSendDone.has(key)) return;
  firstSendDone.add(key);
  sendVerificationEmailFor(userId, email, name, origin, true).catch(() => {
    firstSendDone.delete(key);
    console.warn("[email-verify] Automatic verification email failed; manual resend available.");
  });
}

export async function sendVerificationEmailFor(
  userId: string, email: string, name: string, origin: string, automatic = false,
): Promise<"sent" | "throttled" | "alreadyVerified"> {
  // A database row lock serializes requests across processes, not just one Node instance.
  const result = await db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!user || user.email !== email) throw new Error("Account email changed. Refresh and try again.");
    if (user.emailVerified) return { status: "alreadyVerified" as const };
    const [latest] = await tx.select().from(emailVerificationTokens)
      .where(and(eq(emailVerificationTokens.userId, userId), eq(emailVerificationTokens.email, email)))
      .orderBy(desc(emailVerificationTokens.createdAt)).limit(1);
    if (latest && (automatic || (latest.createdAt && Date.now() - latest.createdAt.getTime() < 60_000))) {
      return { status: "throttled" as const };
    }
    // Shared allowance across +tag aliases; the lock stops parallel accounts racing past it.
    const limitKey = emailLimitKey(email);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${limitKey}))`);
    const recent = await tx.select().from(emailVerificationTokens).where(and(
      gt(emailVerificationTokens.createdAt, new Date(Date.now() - 15 * 60_000)),
      sql`regexp_replace(lower(${emailVerificationTokens.email}), '^([^+@]+)\\+[^@]*@', '\\1@') = ${limitKey}`,
    )).limit(5);
    if (recent.length >= 5) return { status: "throttled" as const };
    const raw = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
    await tx.insert(emailVerificationTokens).values({
      tokenHash,
      userId, email, createdAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    });
    return { status: "send" as const, raw, tokenHash, idempotencyKey: `platform-verification/${tokenHash}` };
  });
  if (result.status !== "send") return result.status;
  const verifyUrl = new URL("/api/auth/verify-email", origin);
  verifyUrl.searchParams.set("token", result.raw);
  await startAttempt(result.tokenHash, userId, email);
  const sent = await sendEmailVerification(email, {
    name,
    verifyUrl: verifyUrl.toString(),
    idempotencyKey: result.idempotencyKey,
  });
  // Keep the claim after failures: ambiguous provider errors must not cause an email flood.
  await finishAttempt(result.tokenHash, sent);
  if (sent.status !== "accepted") throw new VerificationSendError(sent.status);
  return "sent";
}

// A link alone proves who can read the mailbox, not who chose the password.
// Confirmation therefore also needs a session for that same account, so a
// stranger who signed up with someone else's address never gets it confirmed.
export async function verifyEmailToken(token: string, signedInUserId?: string): Promise<string> {
  if (!token) return "missing";
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(emailVerificationTokens)
      .where(eq(emailVerificationTokens.tokenHash, tokenHash)).for("update");
    if (!row) return { status: "invalid" };
    const [user] = await tx.select().from(users).where(eq(users.id, row.userId)).for("update");
    if (!user || user.email !== row.email) return { status: "invalid" };
    if (row.usedAt) return { status: user.emailVerified ? "used" : "invalid" };
    if (row.expiresAt <= new Date()) return { status: "expired" };
    if (!user.emailVerified && signedInUserId !== row.userId) return { status: "signin" };
    await tx.update(emailVerificationTokens).set({ usedAt: new Date() })
      .where(eq(emailVerificationTokens.tokenHash, tokenHash));
    if (user.emailVerified) return { status: "used" };
    await tx.update(users).set({ emailVerified: new Date(), updatedAt: new Date() })
      .where(eq(users.id, row.userId));
    return { status: "ok", user };
  });
  if (result.user?.email) {
    await sendWelcomeEmail(result.user.email, result.user.firstName || result.user.email.split("@")[0])
      .catch(() => false);
  }
  return result.status;
}

// Confirmation from a proof the sign-in service already checked (see cfBridge).
export async function confirmProvenEmail(userId: string, email: string): Promise<boolean> {
  const [user] = await db.update(users).set({ emailVerified: new Date(), updatedAt: new Date() })
    .where(and(eq(users.id, userId), eq(users.email, email), isNull(users.emailVerified)))
    .returning();
  if (!user?.email) return false;
  void sendWelcomeEmail(user.email, user.firstName || user.email.split("@")[0]).catch(() => false);
  return true;
}
