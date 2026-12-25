// What happened to each account verification email. Never stores links or tokens.
import { pool } from "./db";
import { checkResendDelivery } from "../shared/mail-delivery-status";

export const VERIFICATION_MAIL_SCHEMA = `
CREATE TABLE IF NOT EXISTS verification_email_attempts (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL,
  provider TEXT,
  message_id TEXT,
  reason TEXT,
  checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_email_attempts_user ON verification_email_attempts(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS verification_email_attempts_recent ON verification_email_attempts(created_at DESC);
`;

export type MailState =
  | "none" | "sending" | "accepted" | "delivered" | "delayed"
  | "bounced" | "complained" | "suppressed" | "rejected" | "uncertain";

export type MailAttempt = {
  token_hash: string; user_id: string; email: string; status: MailState;
  provider: string | null; message_id: string | null; reason: string | null;
  checked_at: Date | null; created_at: Date;
};

// Logging must never stop an email from being sent or an account from loading.
async function safely<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try { return await work(); }
  catch (error: any) {
    console.warn("[verification-mail] log unavailable", { code: error?.code || "UNKNOWN" });
    return fallback;
  }
}

export async function prepareVerificationMailLog(): Promise<void> {
  await safely(async () => { await pool.query(VERIFICATION_MAIL_SCHEMA); }, undefined);
}

export async function startAttempt(tokenHash: string, userId: string, email: string): Promise<void> {
  await safely(async () => {
    await pool.query(
      `INSERT INTO verification_email_attempts(token_hash,user_id,email,status) VALUES($1,$2,$3,'sending')
       ON CONFLICT(token_hash) DO NOTHING`, [tokenHash, userId, email]);
  }, undefined);
}

export async function finishAttempt(tokenHash: string, result: {
  status: MailState; provider?: string; messageId?: string; reason?: string;
}): Promise<void> {
  await safely(async () => {
    await pool.query(
      `UPDATE verification_email_attempts SET status=$2,provider=$3,message_id=$4,reason=$5 WHERE token_hash=$1`,
      [tokenHash, result.status, result.provider || null, result.messageId || null, result.reason || null]);
  }, undefined);
}

const FINAL_STATES: Record<string, MailState> = {
  delivered: "delivered", bounced: "bounced", complained: "complained",
  delivery_delayed: "delayed", suppressed: "suppressed", failed: "rejected",
};

/** Asks the provider what became of an accepted message. Read-only; never resends. */
async function refresh(row: MailAttempt): Promise<MailAttempt> {
  if (row.provider !== "resend" || !row.message_id || !["accepted", "delayed"].includes(row.status)) return row;
  if (row.checked_at && Date.now() - row.checked_at.getTime() < 30_000) return row;
  const check = await checkResendDelivery(row.message_id, process.env.RESEND_API_KEY);
  const status = (check.status && FINAL_STATES[check.status]) || row.status;
  await safely(async () => {
    await pool.query(`UPDATE verification_email_attempts SET status=$2,checked_at=now() WHERE token_hash=$1`,
      [row.token_hash, status]);
  }, undefined);
  return { ...row, status };
}

/** A report pushed by your own mail server. A bounce or complaint is final. */
export async function recordDelivery(messageId: string, status: "delivered" | "bounced" | "complained" | "delayed"): Promise<void> {
  await safely(async () => {
    await pool.query(
      `UPDATE verification_email_attempts SET status=$2,checked_at=now()
       WHERE message_id=$1 AND status NOT IN ('bounced','complained')
       AND NOT (status='delivered' AND $2='delayed')`, [messageId, status]);
  }, undefined);
}

export async function latestAttempt(userId: string, email: string): Promise<MailAttempt | null> {
  const row = await safely(async () => (await pool.query(
    `SELECT * FROM verification_email_attempts WHERE user_id=$1 AND email=$2 ORDER BY created_at DESC LIMIT 1`,
    [userId, email])).rows[0] as MailAttempt | undefined, undefined);
  return row ? refresh(row) : null;
}

/** Founder support view. Throws so an unavailable log is not shown as "no emails". */
export async function recentAttempts(search: string) {
  const rows = (await pool.query(
    `SELECT * FROM verification_email_attempts WHERE $1='' OR position($1 in lower(email))>0
     ORDER BY created_at DESC LIMIT 50`, [search.trim().toLowerCase().slice(0, 254)])).rows as MailAttempt[];
  const fresh = await Promise.all(rows.map((row, index) => index < 10 ? refresh(row) : row));
  return fresh.map(row => ({
    email: row.email, status: row.status, reason: row.reason,
    messageId: row.message_id, createdAt: row.created_at,
  }));
}
