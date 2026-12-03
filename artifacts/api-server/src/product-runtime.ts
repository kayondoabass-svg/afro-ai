import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { isFounderEmail } from "./founder-access";
import { isExpired, ProductAccessError, PRODUCT_PERIOD_MS, USSD_LIMITS } from "./product-policy";
import { COST_CENTS, DAILY_REQUEST_LIMITS, type UserPlan } from "./replit_integrations/quota";

type Database = Pick<Pool, "connect">;
export type ProductOperation = { id: string; founder: boolean };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export async function ownerTransaction<T>(database: Database, ownerId: string,
  run: (connection: PoolClient, owner: any) => Promise<T>): Promise<T> {
  const c = await database.connect();
  try {
    await c.query("BEGIN");
    const owner = (await c.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [ownerId])).rows[0];
    if (!owner) throw new ProductAccessError(401, "OWNER_NOT_FOUND", "Owner account is unavailable.");
    const result = await run(c, owner);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally { c.release(); }
}
function liveUssd(sub: any) {
  if (!sub || sub.status !== "active" || isExpired(sub.expires_at))
    throw new ProductAccessError(402, "SUBSCRIPTION_REQUIRED", "An active USSD package is required.");
  const limits = USSD_LIMITS[sub.plan];
  if (!limits) throw new ProductAccessError(402, "UNKNOWN_PACKAGE", "USSD package needs review.");
  return limits;
}
/** Owner lock is shared by wallet reservations, renewals and product admission. */
export async function reserveProductAi(database: Database, ownerId: string, product: "chatbot" | "ussd",
  operationKey: string = randomUUID()): Promise<ProductOperation> {
  return ownerTransaction(database, ownerId, async (c, owner) => {
    const key = digest(operationKey);
    const existing = (await c.query(`SELECT id FROM product_ai_operations
      WHERE user_id=$1 AND product=$2 AND operation_key=$3`, [ownerId, product, key])).rows[0];
    if (existing) throw new ProductAccessError(409, "OPERATION_ALREADY_SUBMITTED",
      "This request was already submitted. It will not be generated or charged again.");
    const founder = isFounderEmail(owner.email || "");
    let subscriptionId: number | null = null;
    let period: Date | null = null;
    let wallet = 0;
    let meterDaily = product === "ussd";
    if (product === "chatbot") {
      const sub = (await c.query(`SELECT * FROM chatbot_subscriptions WHERE user_id=$1
        ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`, [ownerId])).rows[0];
      // Preserve legacy free widgets without an unlimited provider-cost bypass:
      // their replies share the account's existing daily chat allowance.
      if (!sub) meterDaily = true;
      if (!founder && sub) {
        if (sub.status !== "active" || isExpired(sub.expires_at))
          throw new ProductAccessError(402, "SUBSCRIPTION_EXPIRED", "This chatbot package has expired or is inactive.");
        const start = new Date(sub.period_starts_at ?? sub.activated_at);
        const elapsed = Date.now() - start.getTime();
        period = elapsed >= PRODUCT_PERIOD_MS
          ? new Date(start.getTime() + Math.floor(elapsed / PRODUCT_PERIOD_MS) * PRODUCT_PERIOD_MS) : start;
        if (!Number.isFinite(period.getTime())) throw new ProductAccessError(503, "INVALID_PERIOD", "Package period needs review.");
        const used = elapsed >= PRODUCT_PERIOD_MS ? 0 : sub.replies_used;
        if (sub.replies_limit !== -1 && used >= sub.replies_limit)
          throw new ProductAccessError(429, "REPLY_LIMIT_REACHED", "Monthly chatbot reply limit reached.");
        subscriptionId = sub.id;
        await c.query(`UPDATE chatbot_subscriptions SET replies_used=$2,period_starts_at=$3 WHERE id=$1`,
          [sub.id, used + 1, period]);
      }
    } else if (!founder) {
      const sub = (await c.query(`SELECT * FROM ussd_subscriptions WHERE user_id=$1
        ORDER BY created_at DESC,id DESC LIMIT 1`, [ownerId])).rows[0];
      liveUssd(sub);
      wallet = COST_CENTS.chat; // Explicit owner-funded USSD answers, independent of app-builder plan.
    }
    const plan: UserPlan = ["pro", "business", "payg"].includes(owner.plan) ? owner.plan : "starter";
    const usage = meterDaily ? (await c.query(`SELECT count(*) FILTER (WHERE kind='chat')::int AS used,
      coalesce(sum(cost_cents),0)::int AS spent FROM usage_logs
      WHERE user_id=$1 AND created_at >= (date_trunc('day',NOW() AT TIME ZONE 'UTC'))`, [ownerId])).rows[0] : { used: 0, spent: 0 };
    if (meterDaily && !founder && usage.used >= DAILY_REQUEST_LIMITS.chat[plan])
      throw new ProductAccessError(429, "DAILY_QUOTA_REACHED", "Daily question limit reached. Resets at midnight UTC.");
    if (wallet) {
      if (owner.payg_balance < wallet)
        throw new ProductAccessError(402, "PAYG_INSUFFICIENT_BALANCE", "The owner needs more credits for USSD AI answers.");
      if (owner.payg_limit > 0 && usage.spent + wallet > owner.payg_limit)
        throw new ProductAccessError(402, "PAYG_LIMIT_REACHED", "The owner's daily spending limit was reached.");
      await c.query("UPDATE users SET payg_balance=payg_balance-$2,payg_spent=payg_spent+$2 WHERE id=$1", [ownerId, wallet]);
    }
    const id = randomUUID();
    // Paid chatbot packages use their monthly quota. Free legacy widgets use
    // the platform daily allowance; only USSD AI deducts wallet credit.
    const log = meterDaily ? (await c.query(`INSERT INTO usage_logs(user_id,kind,model,tokens_used,cost_cents)
      VALUES($1,'chat',$2,0,$3) RETURNING id`, [ownerId, `product-reservation:${id}`, wallet])).rows[0] : null;
    await c.query(`INSERT INTO product_ai_operations
      (id,user_id,product,operation_key,subscription_id,period_start,wallet_cents,usage_log_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id, ownerId, product, key, subscriptionId, period, wallet, log?.id ?? null]);
    return { id, founder };
  });
}
/** Failed usable-result delivery releases the customer's fee, not supplier billing. */
export async function finishProductAi(database: Database, ownerId: string, id: string,
  success: boolean, model?: string): Promise<void> {
  await ownerTransaction(database, ownerId, async c => {
    const op = (await c.query("SELECT * FROM product_ai_operations WHERE id=$1 AND user_id=$2 FOR UPDATE", [id, ownerId])).rows[0];
    if (!op || op.state !== "reserved") return;
    if (!success) {
      if (op.wallet_cents) await c.query(`UPDATE users SET payg_balance=payg_balance+$2,
        payg_spent=GREATEST(payg_spent-$2,0) WHERE id=$1`, [ownerId, op.wallet_cents]);
      if (op.subscription_id) await c.query(`UPDATE chatbot_subscriptions SET replies_used=GREATEST(replies_used-1,0)
        WHERE id=$1 AND period_starts_at=$2`, [op.subscription_id, op.period_start]);
    }
    if (op.usage_log_id) await c.query(`UPDATE usage_logs SET model=$2,cost_cents=$3 WHERE id=$1`,
      [op.usage_log_id, success ? (model || "product-completed") : "product-failed", success ? op.wallet_cents : 0]);
    await c.query("UPDATE product_ai_operations SET state=$2 WHERE id=$1", [id, success ? "completed" : "failed"]);
  });
}

/** One allowance per distinct gateway session, not per menu request. */
export async function admitUssdSession(database: Database, ownerId: string, appId: number, sessionId: unknown, phone: unknown) {
  if (typeof sessionId !== "string" || !sessionId || sessionId.length > 200 ||
      typeof phone !== "string" || phone.length > 40)
    throw new ProductAccessError(400, "INVALID_SESSION", "A valid gateway session is required.");
  return ownerTransaction(database, ownerId, async (c, owner) => {
    const app = (await c.query("SELECT id,is_active FROM ussd_apps WHERE id=$1 AND user_id=$2", [appId, ownerId])).rows[0];
    if (!app?.is_active) throw new ProductAccessError(403, "INACTIVE_APP", "This service is inactive.");
    const sub = (await c.query(`SELECT * FROM ussd_subscriptions WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1`, [ownerId])).rows[0];
    const founder = isFounderEmail(owner.email || "");
    const limits = founder ? { sessions: -1 } : liveUssd(sub);
    const anchor = new Date(sub?.activated_at ?? "2024-01-01T00:00:00Z");
    const elapsed = Math.max(0, Date.now() - anchor.getTime());
    const period = new Date(anchor.getTime() + Math.floor(elapsed / PRODUCT_PERIOD_MS) * PRODUCT_PERIOD_MS);
    const hash = digest(JSON.stringify([sessionId, phone]));
    const existing = (await c.query(`SELECT 1 FROM ussd_session_usage
      WHERE user_id=$1 AND app_id=$2 AND session_hash=$3 AND period_start=$4`, [ownerId, appId, hash, period])).rowCount;
    if (existing) return;
    const count = (await c.query("SELECT count(*)::int AS n FROM ussd_session_usage WHERE user_id=$1 AND period_start=$2", [ownerId, period])).rows[0].n;
    if (limits.sessions !== -1 && count >= limits.sessions)
      throw new ProductAccessError(429, "SESSION_LIMIT_REACHED", "Monthly USSD session limit reached.");
    await c.query("INSERT INTO ussd_session_usage(user_id,app_id,session_hash,period_start) VALUES($1,$2,$3,$4)", [ownerId, appId, hash, period]);
    await c.query("UPDATE ussd_apps SET sessions_used=sessions_used+1 WHERE id=$1", [appId]);
  });
}

