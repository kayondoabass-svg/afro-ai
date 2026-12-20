import { db, pool } from "./db";
import { redactPrivateCredentials } from "./chat-credential-safety";

export type ChatSignalKind =
  | "completed"
  | "project_agent_completed"
  | "project_mode_completed"
  | "needs_name_clarification"
  | "kb_miss"
  | "model_fallback"
  | "provider_error"
  | "project_edit_failed"
  | "quota_or_budget_blocked"
  | "user_feedback_up"
  | "user_feedback_down";

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?<!\w)(?:\+?\d[\d\s().-]{7,}\d)(?!\w)/g;

/** Redacts credentials, emails, and phone numbers before storing analytics text. */
export function redactAnalyticsText(input: unknown, maxLength: number): string | null {
  if (typeof input !== "string" || !input.trim()) return null;
  const cleaned = redactPrivateCredentials(input)
    .replace(EMAIL_RE, "[EMAIL REDACTED]")
    .replace(PHONE_RE, "[PHONE REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
  return cleaned || null;
}

export function isQuestionOrHelpTurn(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  // Never treat explicit new-build prompts as KB misses
  if (/\b(?:build|create|make|generate|design)\s+(?:me\s+)?(?:a|an|new)\s+(?:website|site|landing\s*page|web\s*app|store|portfolio|page|app|dashboard|game)\b/i.test(trimmed)) {
    return false;
  }
  return /\?|^\s*(?:what|why|how|where|when|who|which|can|could|does|do|is|are|explain|summarize|review|read|check|help|setup|connect|fix|troubleshoot|debug)\b/i.test(trimmed);
}

let tableEnsurePromise: Promise<void> | null = null;

export async function ensureChatAnalyticsTable(): Promise<void> {
  if (!tableEnsurePromise) {
    tableEnsurePromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS chat_analytics_events (
          id SERIAL PRIMARY KEY,
          user_id TEXT NOT NULL,
          conversation_id INTEGER NOT NULL,
          mode TEXT NOT NULL,
          kind TEXT NOT NULL,
          model TEXT,
          detail TEXT,
          prompt_excerpt TEXT,
          metadata JSONB,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS chat_analytics_events_created_at_idx ON chat_analytics_events (created_at);
        CREATE INDEX IF NOT EXISTS chat_analytics_events_kind_idx ON chat_analytics_events (kind);
      `);
    })().catch((err) => {
      tableEnsurePromise = null;
      throw err;
    });
  }
  return tableEnsurePromise;
}

export async function recordChatSignal(params: {
  userId: string;
  conversationId: number;
  mode: "founder" | "builder";
  kind: ChatSignalKind;
  model?: string;
  detail?: string;
  promptExcerpt?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const entry = {
      ts: new Date().toISOString(),
      userId: params.userId,
      conversationId: params.conversationId,
      mode: params.mode,
      kind: params.kind,
      model: params.model || null,
      detail: redactAnalyticsText(params.detail, 400),
      promptExcerpt: redactAnalyticsText(params.promptExcerpt, 200),
      metadata: params.metadata || null,
    };
    console.info("[chat-analytics]", JSON.stringify(entry));

    await ensureChatAnalyticsTable();
    const { chatAnalyticsEvents } = await import("@shared/schema");
    await db.insert(chatAnalyticsEvents).values({
      userId: entry.userId,
      conversationId: entry.conversationId,
      mode: entry.mode,
      kind: entry.kind,
      model: entry.model,
      detail: entry.detail,
      promptExcerpt: entry.promptExcerpt,
      metadata: entry.metadata,
    });
  } catch {
    // Analytics must never break a live chat response
  }
}

export interface AnalyticsRowLike {
  userId: string;
  conversationId: number;
  kind: string;
  model: string | null;
  detail: string | null;
  promptExcerpt: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export function summarizeMonthlyChatAnalytics(rows: AnalyticsRowLike[], month: string) {
  const counts: Record<string, number> = {};
  const models: Record<string, number> = {};
  const skills: Record<string, { activations: number; up: number; down: number }> = {};
  const promptVersions: Record<string, { runs: number; up: number; down: number; trimmedTurns: number }> = {};
  const conversationSkills = new Map<number, string[]>();
  const conversationPromptVersion = new Map<number, string>();
  const uniqueUsers = new Set<string>();
  const kbMisses: Array<{ prompt: string; conversationId: number; ts: string }> = [];
  const downVoteReasons: Array<{ reason: string; conversationId: number; ts: string }> = [];

  let completedTurns = 0;
  let versionSavedTurns = 0;
  let errorTurns = 0;
  let quotaBlockedTurns = 0;
  let feedbackUp = 0;
  let feedbackDown = 0;

  for (const row of rows) {
    if (row.userId) uniqueUsers.add(row.userId);
    counts[row.kind] = (counts[row.kind] || 0) + 1;
    if (row.model) models[row.model] = (models[row.model] || 0) + 1;

    if (row.kind === "completed" || row.kind === "project_agent_completed" || row.kind === "project_mode_completed") {
      completedTurns++;
      if (row.metadata && row.metadata.versionSaved === true) versionSavedTurns++;
      const activeSkills = Array.isArray(row.metadata?.activeSkills)
        ? (row.metadata.activeSkills as unknown[]).filter((s): s is string => typeof s === "string" && s.length > 0)
        : [];
      if (activeSkills.length > 0) {
        conversationSkills.set(row.conversationId, activeSkills);
        for (const name of activeSkills) {
          if (!skills[name]) skills[name] = { activations: 0, up: 0, down: 0 };
          skills[name].activations++;
        }
      }
      const pv = typeof row.metadata?.promptVersion === "string" ? row.metadata.promptVersion : "";
      if (pv) {
        conversationPromptVersion.set(row.conversationId, pv);
        if (!promptVersions[pv]) promptVersions[pv] = { runs: 0, up: 0, down: 0, trimmedTurns: 0 };
        promptVersions[pv].runs++;
        const tt = Number(row.metadata?.trimmedTurns);
        if (Number.isFinite(tt) && tt > 0) promptVersions[pv].trimmedTurns += tt;
      }
    } else if (row.kind === "provider_error" || row.kind === "project_edit_failed") {
      errorTurns++;
    } else if (row.kind === "quota_or_budget_blocked") {
      quotaBlockedTurns++;
    } else if (row.kind === "user_feedback_up") {
      feedbackUp++;
      for (const name of conversationSkills.get(row.conversationId) || []) {
        if (!skills[name]) skills[name] = { activations: 0, up: 0, down: 0 };
        skills[name].up++;
      }
      const pvUp = conversationPromptVersion.get(row.conversationId);
      if (pvUp && promptVersions[pvUp]) promptVersions[pvUp].up++;
    } else if (row.kind === "user_feedback_down") {
      feedbackDown++;
      for (const name of conversationSkills.get(row.conversationId) || []) {
        if (!skills[name]) skills[name] = { activations: 0, up: 0, down: 0 };
        skills[name].down++;
      }
      const pvDown = conversationPromptVersion.get(row.conversationId);
      if (pvDown && promptVersions[pvDown]) promptVersions[pvDown].down++;
      if (row.detail && downVoteReasons.length < 30) {
        downVoteReasons.push({
          reason: row.detail,
          conversationId: row.conversationId,
          ts: row.createdAt.toISOString(),
        });
      }
    } else if (row.kind === "kb_miss" && row.promptExcerpt && kbMisses.length < 30) {
      kbMisses.push({
        prompt: row.promptExcerpt,
        conversationId: row.conversationId,
        ts: row.createdAt.toISOString(),
      });
    }
  }

  const totalAttempts = completedTurns + errorTurns + quotaBlockedTurns;
  const totalFeedback = feedbackUp + feedbackDown;
  const roundRate = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 1000 : 0);

  return {
    month,
    totalEvents: rows.length,
    activeUsers: uniqueUsers.size,
    counts,
    models,
    skills,
    promptVersions,
    rates: {
      errorRate: roundRate(errorTurns, totalAttempts),
      quotaBlockRate: roundRate(quotaBlockedTurns, totalAttempts),
      versionSaveRate: roundRate(versionSavedTurns, completedTurns),
      positiveFeedbackRate: roundRate(feedbackUp, totalFeedback),
    },
    feedback: {
      up: feedbackUp,
      down: feedbackDown,
    },
    kbMisses,
    downVoteReasons,
  };
}
