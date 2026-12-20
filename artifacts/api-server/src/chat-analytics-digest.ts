import { and, gte, lt } from "drizzle-orm";
import { db, pool } from "./db";
import { ensureChatAnalyticsTable, summarizeMonthlyChatAnalytics } from "./chat-analytics";
import { sendMonthlyChatAnalyticsReport } from "./mailer";
import { FOUNDER_EMAIL } from "./replit_integrations/auth/replitAuth";

let digestTablePromise: Promise<void> | null = null;

export async function ensureChatAnalyticsDigestTable(): Promise<void> {
  if (!digestTablePromise) {
    digestTablePromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS chat_analytics_digest_runs (
          month TEXT PRIMARY KEY,
          recipient TEXT NOT NULL,
          sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    })().catch((err) => {
      digestTablePromise = null;
      throw err;
    });
  }
  return digestTablePromise;
}

export function getPreviousMonthKey(now = new Date()): string {
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const y = prev.getUTCFullYear();
  const m = String(prev.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function resolveFounderDigestRecipient(): string {
  return (process.env.FOUNDER_EMAIL || FOUNDER_EMAIL || "kayondoabass@gmail.com").trim();
}

export async function loadMonthlyChatAnalytics(month: string) {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  await ensureChatAnalyticsTable();
  const { chatAnalyticsEvents } = await import("@shared/schema");
  const rows = await db
    .select()
    .from(chatAnalyticsEvents)
    .where(and(gte(chatAnalyticsEvents.createdAt, start), lt(chatAnalyticsEvents.createdAt, end)));
  return summarizeMonthlyChatAnalytics(rows, month);
}

export async function getMonthlyDigestSentAt(month: string): Promise<string | null> {
  try {
    await ensureChatAnalyticsDigestTable();
    const { rows } = await pool.query(
      `SELECT sent_at FROM chat_analytics_digest_runs WHERE month = $1 LIMIT 1`,
      [month],
    );
    return rows[0]?.sent_at ? new Date(rows[0].sent_at).toISOString() : null;
  } catch {
    return null;
  }
}

export async function sendFounderMonthlyChatDigest(
  month: string,
  opts?: { force?: boolean; recipient?: string },
): Promise<{ sent: boolean; skipped?: boolean; month: string; recipient: string; sentAt: string | null }> {
  const recipient = (opts?.recipient || resolveFounderDigestRecipient()).trim();
  await ensureChatAnalyticsDigestTable();

  if (!opts?.force) {
    const existing = await getMonthlyDigestSentAt(month);
    if (existing) {
      return { sent: false, skipped: true, month, recipient, sentAt: existing };
    }
  }

  const summary = await loadMonthlyChatAnalytics(month);
  const ok = await sendMonthlyChatAnalyticsReport(recipient, summary);
  if (!ok) {
    return { sent: false, month, recipient, sentAt: null };
  }

  const now = new Date();
  await pool.query(
    `INSERT INTO chat_analytics_digest_runs (month, recipient, sent_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (month) DO UPDATE SET recipient = EXCLUDED.recipient, sent_at = EXCLUDED.sent_at`,
    [month, recipient, now],
  );
  return { sent: true, month, recipient, sentAt: now.toISOString() };
}

/**
 * Starts the automatic monthly founder chat-review email scheduler.
 * Checks on startup and every 6 hours; sends the previous month's report once
 * (idempotent via chat_analytics_digest_runs so restarts never duplicate emails).
 */
export function startMonthlyChatDigestScheduler(): NodeJS.Timeout {
  const tick = async () => {
    try {
      const prevMonth = getPreviousMonthKey();
      const res = await sendFounderMonthlyChatDigest(prevMonth, { force: false });
      if (res.sent) {
        console.log(`[chat-digest] Sent monthly founder chat-reviews email for ${prevMonth}.`);
      }
    } catch (err) {
      console.error("[chat-digest] Monthly check failed:", err);
    }
  };
  void tick();
  const timer = setInterval(() => {
    void tick();
  }, 6 * 60 * 60 * 1000);
  timer.unref();
  return timer;
}
