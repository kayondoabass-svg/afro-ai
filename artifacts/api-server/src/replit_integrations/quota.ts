import type { Request, Response, NextFunction, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { and, eq, gte, sql, or, lt, isNull } from "drizzle-orm";
import { db } from "../db";
import { users, usageLogs } from "@shared/schema";
import { storage } from "../storage";
import { sendQuotaReachedEmail } from "../mailer";
import { isFounderEmail } from "../founder-access";
import { FREE_DAILY_CAP_MESSAGE } from "@shared/credit-checkout";

export type AiKind = "chat" | "image" | "audio" | "video";
export type UserPlan = "starter" | "pro" | "business" | "payg";

// Daily caps tightened May 2026 to stop free-tier money-burn. Previous
// starter limits (chat 200/day, image 10/day) let curious free users consume
// up to ~$72/month of AI cost against $0 of revenue. New starter caps keep
// the worst-case monthly cost on Gemini Flash + Imagen 3 under $2/user.
//
// Video is BUSINESS-ONLY because Veo 2 costs ~$0.35/second of generated video
// and even 5 seconds/day caps at ~$1.75/user/day = $52/mo on a $25 plan.
export const DAILY_REQUEST_LIMITS: Record<AiKind, Record<UserPlan, number>> = {
  // Chat raised starter 30→100: one app build is 5-15 messages, 30 was
  // exhausting users mid-project. Worst-case starter spend on Flash Lite
  // is still ~3¢/user/day even at 100 messages.
  chat:  { starter: 100, pro: 1000, business: 3000, payg: 10000 },
  image: { starter: 5,   pro: 50,   business: 200,  payg: 1000 },
  audio: { starter: 20,  pro: 400,  business: 800,  payg: 2000 },
  // Video = "video clips per day". Each clip is hard-capped at 5 seconds in
  // server/veo.ts so total Veo cost per user/day stays bounded.
  video: { starter: 0,   pro: 0,    business: 5,    payg: 50   },
};

// Free (starter) image generation is strictly capped at 5 per rolling 7-day week
// and 20 per rolling 30-day month so free users cannot exhaust 150 images/month.
export const FREE_IMAGE_WEEKLY_LIMIT = 5;
export const FREE_IMAGE_MONTHLY_LIMIT = 20;

export function evaluateFreeImageCap(usedWeek: number, usedMonth: number): {
  allowed: boolean;
  code?: "WEEKLY_IMAGE_QUOTA_REACHED" | "MONTHLY_IMAGE_QUOTA_REACHED";
  limit?: number;
  used?: number;
  error?: string;
} {
  if (usedWeek >= FREE_IMAGE_WEEKLY_LIMIT) {
    return {
      allowed: false,
      code: "WEEKLY_IMAGE_QUOTA_REACHED",
      limit: FREE_IMAGE_WEEKLY_LIMIT,
      used: usedWeek,
      error: `Free accounts can generate up to ${FREE_IMAGE_WEEKLY_LIMIT} images per week (${FREE_IMAGE_MONTHLY_LIMIT} per month). Upgrade your plan or top up credits to generate more.`,
    };
  }
  if (usedMonth >= FREE_IMAGE_MONTHLY_LIMIT) {
    return {
      allowed: false,
      code: "MONTHLY_IMAGE_QUOTA_REACHED",
      limit: FREE_IMAGE_MONTHLY_LIMIT,
      used: usedMonth,
      error: `Free accounts can generate up to ${FREE_IMAGE_MONTHLY_LIMIT} images per month (${FREE_IMAGE_WEEKLY_LIMIT} per week). Upgrade your plan or top up credits to generate more.`,
    };
  }
  return { allowed: true };
}

// PAYG charge per generation. Must clear provider cost + Pesapal fees (~3.5%).
// gemini-2.5-flash chat ~0.2c, imagen-3 ~4c, veo-2 ~5s clip ~175c.
export const COST_CENTS: Record<AiKind, number> = {
  chat: 2,
  image: 10,
  audio: 5,
  video: 200, // 5-second Veo 2 clip ≈ $1.75 wholesale, charge $2.00
};

function planOf(raw: unknown): UserPlan {
  return (raw === "pro" || raw === "business" || raw === "payg") ? raw : "starter";
}

function startOfUtcDay(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function friendlyMinutesUntilMidnightUtc(): number {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60_000));
}

function nextUtcMidnightIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

// Best-effort fire-and-forget email notification. Dedups: at most one quota
// email per user per 24h, tracked via users.quotaEmailSentAt. Failures (no
// email on file, SES error, suppression list) are swallowed silently — we
// must never block a legit AI request on email infrastructure.
async function maybeSendQuotaEmail(opts: {
  userId: string;
  kind: AiKind;
  used: number;
  limit: number;
  plan: UserPlan;
}): Promise<void> {
  try {
    // Atomic claim: only one concurrent request will win the row update.
    // We "claim" the 24h slot first, then send. If send fails, we roll back
    // the timestamp so the next request can retry.
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const claimed = await db
      .update(users)
      .set({ quotaEmailSentAt: new Date() as any })
      .where(and(
        eq(users.id, opts.userId),
        or(
          isNull(users.quotaEmailSentAt),
          lt(users.quotaEmailSentAt, cutoff),
        ),
      ))
      .returning({ email: users.email, firstName: users.firstName, prev: users.quotaEmailSentAt });
    if (claimed.length === 0) return; // someone else already claimed the 24h slot
    const u = claimed[0];
    if (!u?.email) return;
    const resetHours = Math.max(1, Math.round(friendlyMinutesUntilMidnightUtc() / 60));
    const sent = await sendQuotaReachedEmail(u.email, {
      name: u.firstName || undefined,
      kind: opts.kind,
      used: opts.used,
      limit: opts.limit,
      plan: opts.plan,
      resetHours,
    });
    if (!sent) {
      // Roll back the claim so a future request can retry.
      await db.update(users)
        .set({ quotaEmailSentAt: (u.prev ?? null) as any })
        .where(eq(users.id, opts.userId));
    }
  } catch (e) {
    console.error("[maybeSendQuotaEmail] swallowed error:", e);
  }
}

// Attach standard quota headers to every AI response so the client can show
// a soft warning toast at 80%, etc. Cheap — just sets headers on the res
// object that has already been resolved by the middleware.
function setQuotaHeaders(res: Response, opts: {
  kind: AiKind;
  used: number;
  limit: number;
  plan: UserPlan;
}): void {
  try {
    res.setHeader("X-AfroAI-Quota-Kind", opts.kind);
    res.setHeader("X-AfroAI-Quota-Used", String(opts.used));
    res.setHeader("X-AfroAI-Quota-Limit", String(opts.limit));
    res.setHeader("X-AfroAI-Quota-Percent", String(Math.min(100, Math.round((opts.used / Math.max(1, opts.limit)) * 100))));
    res.setHeader("X-AfroAI-Quota-Plan", opts.plan);
    res.setHeader("X-AfroAI-Quota-Resets-At", nextUtcMidnightIso());
  } catch { /* response already sent — ignore */ }
}

export const aiBurstLimiters: Record<AiKind, RequestHandler> = {
  chat: rateLimit({
    windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false,
    message: { error: "Too many chat requests. Please slow down and try again in a minute." },
  }),
  image: rateLimit({
    windowMs: 60_000, max: 10, standardHeaders: true, legacyHeaders: false,
    message: { error: "Too many image generations. Please wait a minute and try again." },
  }),
  audio: rateLimit({
    windowMs: 60_000, max: 20, standardHeaders: true, legacyHeaders: false,
    message: { error: "Too many voice messages. Please wait a minute and try again." },
  }),
  video: rateLimit({
    windowMs: 60_000, max: 2, standardHeaders: true, legacyHeaders: false,
    message: { error: "Too many video generations. Please wait a minute and try again." },
  }),
};

// For public AI endpoints (USSD, widget, demo, programmatic API) — keyed by IP
// so a single bad client can't burn an owner's plan quota or our global budget.
export const publicAiBurstLimiter: RequestHandler = rateLimit({
  windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many requests from this client. Please slow down." },
});

// Inline helper used by routes that have a non-standard auth model
// (USSD app key, widget API key, etc.) — enforces the SAME daily request
// cap that aiQuotaGuard does, billed against the owning user.
//
// Returns null on success, or { status, body, retryAfter? } on cap-hit.
export async function assertOwnerDailyCap(opts: {
  ownerUserId: string;
  kind: AiKind;
}): Promise<null | { status: number; body: any; retryAfterSeconds?: number }> {
  try {
    const [u] = await db
      .select({ plan: users.plan, email: users.email })
      .from(users)
      .where(eq(users.id, opts.ownerUserId));
    if (!u) {
      return { status: 404, body: { error: "Owner account not found." } };
    }
    if (isFounderEmail(u.email)) return null;
    const plan = planOf(u.plan);
    const dailyMax = DAILY_REQUEST_LIMITS[opts.kind][plan];
    const since = startOfUtcDay();
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(usageLogs)
      .where(and(eq(usageLogs.userId, opts.ownerUserId), gte(usageLogs.createdAt, since)));
    const used = row?.n ?? 0;
    if (used >= dailyMax) {
      const minutes = friendlyMinutesUntilMidnightUtc();
      return {
        status: 429,
        retryAfterSeconds: minutes * 60,
        body: {
          error: `Daily ${opts.kind} limit reached for this account. Resets in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
          code: "DAILY_QUOTA_REACHED",
          retryAfterSeconds: minutes * 60,
        },
      };
    }
    return null;
  } catch (err) {
    console.error("[assertOwnerDailyCap] error:", err);
    return { status: 503, body: { error: "Usage checks are temporarily unavailable. Please try again later.",
      code: "QUOTA_CHECK_UNAVAILABLE" } };
  }
}

// Global per-day call ceiling for public, unauthenticated endpoints
// (e.g. /api/demo-chat). Backed by an in-memory counter keyed by UTC date.
// Resets automatically when the date changes.
const _publicGlobalDay: { date: string; count: number } = { date: "", count: 0 };

export function checkAndBumpPublicGlobalCap(maxPerDay: number): boolean {
  const today = startOfUtcDay().toISOString().slice(0, 10);
  if (_publicGlobalDay.date !== today) {
    _publicGlobalDay.date = today;
    _publicGlobalDay.count = 0;
  }
  if (_publicGlobalDay.count >= maxPerDay) return false;
  _publicGlobalDay.count += 1;
  return true;
}

// Per-IP daily cap for public endpoints. In-memory; resets daily.
const _publicIpDay: Map<string, { date: string; count: number }> = new Map();

export function checkAndBumpPublicIpCap(ip: string, maxPerDayPerIp: number): boolean {
  const today = startOfUtcDay().toISOString().slice(0, 10);
  const cur = _publicIpDay.get(ip);
  if (!cur || cur.date !== today) {
    _publicIpDay.set(ip, { date: today, count: 1 });
    // Best-effort cleanup so the map doesn't grow forever.
    if (_publicIpDay.size > 50_000) {
      Array.from(_publicIpDay.entries()).forEach(([k, v]) => {
        if (v.date !== today) _publicIpDay.delete(k);
      });
    }
    return true;
  }
  if (cur.count >= maxPerDayPerIp) return false;
  cur.count += 1;
  return true;
}

export function aiQuotaGuard(kind: AiKind): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const anyReq = req as any;
      const userId: string | undefined = anyReq.user?.claims?.sub;
      if (!userId) {
        return res.status(401).json({ error: "Please sign in to continue." });
      }

      const [u] = await db
        .select({
          email: users.email,
          plan: users.plan,
          paygBalance: users.paygBalance,
          paygLimit: users.paygLimit,
          paygSpent: users.paygSpent,
        })
        .from(users)
        .where(eq(users.id, userId));

      if (!u) return res.status(401).json({ error: "Please sign in to continue." });
      if (isFounderEmail(u.email)) {
        // Exempt subscription quotas, not burst controls or provider billing.
        anyReq.aiContext = { kind, plan:"business", cost:COST_CENTS[kind], userId };
        res.setHeader("X-AfroAI-Quota-Exempt", "founder");
        return next();
      }

      const plan = planOf(u.plan);
      const cost = COST_CENTS[kind];

      const since = startOfUtcDay();

      if (plan === "payg") {
        if ((u.paygBalance ?? 0) < cost) {
          return res.status(402).json({
            error: "You're out of credits. Top up your pay-as-you-go balance to continue.",
            code: "PAYG_INSUFFICIENT_BALANCE",
          });
        }
        const limit = u.paygLimit ?? 0;
        if (limit > 0) {
          // Sum today's actual spend from usage_logs (NOT cumulative paygSpent).
          // paygSpent has no daily reset — using it would permanently lock users.
          const [spentRow] = await db
            .select({ s: sql<number>`coalesce(sum(${usageLogs.costCents}), 0)::int` })
            .from(usageLogs)
            .where(and(eq(usageLogs.userId, userId), gte(usageLogs.createdAt, since)));
          const spentToday = spentRow?.s ?? 0;
          if (spentToday + cost > limit) {
            return res.status(402).json({
              error: "You've reached your daily spend cap. Raise your limit in settings to continue.",
              code: "PAYG_LIMIT_REACHED",
            });
          }
        }
      }

      if (kind === "image" && plan === "starter") {
        const weekSince = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const monthSince = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const [imgRow] = await db
          .select({
            usedWeek: sql<number>`count(*) FILTER (WHERE ${usageLogs.createdAt} >= ${weekSince})::int`,
            usedMonth: sql<number>`count(*)::int`,
          })
          .from(usageLogs)
          .where(and(eq(usageLogs.userId, userId), eq(usageLogs.kind, "image"), gte(usageLogs.createdAt, monthSince)));
        const usedWeek = imgRow?.usedWeek ?? 0;
        const usedMonth = imgRow?.usedMonth ?? 0;
        const verdict = evaluateFreeImageCap(usedWeek, usedMonth);
        if (!verdict.allowed) {
          setQuotaHeaders(res, { kind, used: verdict.used ?? usedWeek, limit: verdict.limit ?? FREE_IMAGE_WEEKLY_LIMIT, plan });
          void maybeSendQuotaEmail({ userId, kind, used: verdict.used ?? usedWeek, limit: verdict.limit ?? FREE_IMAGE_WEEKLY_LIMIT, plan });
          return res.status(429).json({
            error: verdict.error,
            code: verdict.code,
            kind,
            used: verdict.used,
            limit: verdict.limit,
            weeklyLimit: FREE_IMAGE_WEEKLY_LIMIT,
            monthlyLimit: FREE_IMAGE_MONTHLY_LIMIT,
            percent: 100,
            plan,
            upgradeUrl: "/pricing",
            creditsUrl: "/pricing#payg",
          });
        }
        setQuotaHeaders(res, { kind, used: usedWeek + 1, limit: FREE_IMAGE_WEEKLY_LIMIT, plan });
        anyReq.aiContext = { kind, plan, cost, userId };
        return next();
      }

      const dailyMax = DAILY_REQUEST_LIMITS[kind][plan];
      // Filter by kind so chat usage doesn't exhaust image/audio/video quotas.
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(usageLogs)
        .where(and(eq(usageLogs.userId, userId), eq(usageLogs.kind, kind), gte(usageLogs.createdAt, since)));
      const used = row?.n ?? 0;

      if (used >= dailyMax) {
        const minutes = friendlyMinutesUntilMidnightUtc();
        res.setHeader("Retry-After", String(minutes * 60));
        setQuotaHeaders(res, { kind, used, limit: dailyMax, plan });
        // Fire-and-forget — don't await, don't block the response.
        void maybeSendQuotaEmail({ userId, kind, used, limit: dailyMax, plan });
        return res.status(429).json({
          error: plan === "starter" && dailyMax > 0 ? FREE_DAILY_CAP_MESSAGE : `You've hit today's ${kind} limit (${dailyMax}). It resets in about ${minutes} minute${minutes === 1 ? "" : "s"}. Upgrade your plan for more.`,
          code: "DAILY_QUOTA_REACHED",
          kind,
          used,
          limit: dailyMax,
          percent: 100,
          plan,
          resetsAt: nextUtcMidnightIso(),
          retryAfterSeconds: minutes * 60,
          upgradeUrl: "/pricing",
          creditsUrl: "/pricing#payg",
        });
      }

      // Set soft-warning headers on every successful AI call. Used by the
      // <QuotaNotifications> provider on the client to surface a toast at 80%.
      setQuotaHeaders(res, { kind, used: used + 1, limit: dailyMax, plan });
      anyReq.aiContext = { kind, plan, cost, userId };
      return next();
    } catch (err) {
      console.error("[aiQuotaGuard] error:", err);
      return res.status(503).json({ error: "Couldn't check your usage right now. Please try again." });
    }
  };
}

export async function recordAiUsage(opts: {
  userId: string;
  kind: AiKind;
  model: string;
  tokensUsed?: number;
  conversationId?: number;
  costCents?: number;
  plan?: UserPlan;
}): Promise<void> {
  const cost = opts.costCents ?? COST_CENTS[opts.kind];
  try {
    await storage.createUsageLog({
      userId: opts.userId,
      conversationId: opts.conversationId ?? null as any,
      model: opts.model,
      tokensUsed: opts.tokensUsed ?? 0,
      kind: opts.kind,
      costCents: cost,
    });
  } catch (e) {
    console.error("[recordAiUsage] usage log insert failed:", e);
  }
  if (opts.plan === "payg") {
    try {
      await storage.deductPaygBalance(opts.userId, cost);
    } catch (e) {
      console.error("[recordAiUsage] payg deduct failed:", e);
    }
  }
}
