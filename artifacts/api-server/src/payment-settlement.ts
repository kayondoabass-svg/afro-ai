import type { Pool } from "pg";
import { CREDIT_PACKS } from "../shared/credit-checkout";
import { LOW_CREDIT_THRESHOLD_CENTS } from "../shared/credit-alerts";

export type VerifiedPayment = {
  status_code: number; merchant_reference: string; amount: number; currency: string;
  payment_method?: string; confirmation_code?: string; error?: unknown;
};

function cents(amount: unknown) {
  const value = Number(amount);
  if (amount === null || amount === "" || !Number.isFinite(value) || value <= 0 ||
      !Number.isSafeInteger(Math.round(value * 100))) throw new Error("Invalid payment amount");
  return Math.round(value * 100);
}

/** Only call with a response fetched server-side from the configured provider. */
export function verifyPaymentIdentity(payment: any, trackingId: string, status: VerifiedPayment) {
  const savedTracking = payment.pesapal_tracking_id ?? payment.pesapalTrackingId;
  if (!trackingId || (savedTracking && savedTracking !== trackingId) ||
      status.error ||
      status.merchant_reference !== (payment.merchant_reference ?? payment.merchantReference) ||
      status.currency?.toUpperCase() !== payment.currency?.toUpperCase() ||
      cents(status.amount) !== cents(payment.amount)) {
    throw new Error("Payment verification did not match the saved order");
  }
}

export function verifySettlement(payment: any, trackingId: string, status: VerifiedPayment) {
  verifyPaymentIdentity(payment, trackingId, status);
  if (status.status_code !== 1) throw new Error("Payment is not completed");
}

/** Row locks serialize browser polls, callbacks and repeated IPNs across processes.
 * Completion and purchased access commit together; a crash rolls both back.
 */
export async function settlePayment(pool: Pick<Pool, "connect">, merchantRef: string,
  trackingId: string, status: VerifiedPayment, isFounder: (email: string) => boolean) {
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    const payment = (await conn.query("SELECT * FROM payments WHERE merchant_reference=$1 FOR UPDATE", [merchantRef])).rows[0];
    if (!payment) throw new Error("Payment not found");
    verifySettlement(payment, trackingId, status);
    if (payment.status === "completed") {
      await conn.query("COMMIT");
      return { payment, newlyCompleted: false };
    }
    const account = (await conn.query("SELECT id,email,plan FROM users WHERE id=$1 FOR UPDATE", [payment.user_id])).rows[0];
    if (!account) throw new Error("Payment account not found");
    const plan = String(payment.plan);
    const pack = CREDIT_PACKS.find(p => `payg-${p.key}` === plan);
    if (pack) {
      const balance = (await conn.query(`UPDATE users SET payg_balance=payg_balance+$2,
        plan=CASE WHEN plan='starter' AND NOT $3 THEN 'payg' ELSE plan END,updated_at=NOW()
        WHERE id=$1 RETURNING payg_balance`, [payment.user_id, pack.credits, isFounder(account.email || "")])).rows[0];
      if (balance.payg_balance > LOW_CREDIT_THRESHOLD_CENTS) {
        // An absent reminder table must not roll back purchased credits.
        await conn.query("SAVEPOINT credit_reminder");
        try {
          await conn.query(`UPDATE activity_logs SET metadata=metadata || '{"active":false}'::jsonb
            WHERE user_id=$1 AND event_type='credits.low' AND metadata->>'active'='true'`, [payment.user_id]);
          await conn.query("RELEASE SAVEPOINT credit_reminder");
        } catch { await conn.query("ROLLBACK TO SAVEPOINT credit_reminder"); }
      }
    } else if (["auth-builder","auth-business","auth-scale"].includes(plan)) {
      if (payment.purchase_details?.category!=="auth" || typeof payment.purchase_details.projectId!=="string")
        throw new Error("Auth purchase is missing its project association.");
      const tier=plan.slice(5);
      // Access is prepaid for 30 days; there is no automatic recurring debit.
      // Same-tier renewals extend, package switches begin a new period.
      await conn.query(`INSERT INTO auth_branding_subscriptions(user_id,plan,source,expires_at,payment_id)
        VALUES($1,$2,'payment',NOW()+INTERVAL '30 days',$3)
        ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan,source='payment',
        expires_at=CASE WHEN auth_branding_subscriptions.plan=excluded.plan AND auth_branding_subscriptions.source='payment'
          THEN GREATEST(auth_branding_subscriptions.expires_at,NOW()) ELSE NOW() END + INTERVAL '30 days',
        payment_id=excluded.payment_id,updated_at=NOW()`,[payment.user_id,tier,payment.id]);
    } else if (["chatbot-starter", "chatbot-business", "chatbot-agency"].includes(plan)) {
      const [replies, bots] = plan === "chatbot-starter" ? [1000, 1] : plan === "chatbot-business" ? [5000, 5] : [20000, -1];
      const updated = await conn.query(`UPDATE chatbot_subscriptions SET
        replies_used=CASE WHEN status='active' AND replace(plan,'chatbot-','')=$2
          AND (expires_at IS NULL OR expires_at>NOW()) THEN replies_used ELSE 0 END,
        period_starts_at=CASE WHEN status='active' AND replace(plan,'chatbot-','')=$2
          AND (expires_at IS NULL OR expires_at>NOW()) THEN period_starts_at ELSE NOW() END,
        expires_at=CASE WHEN status='active' AND replace(plan,'chatbot-','')=$2
          THEN GREATEST(COALESCE(expires_at,NOW()),NOW()) ELSE NOW() END+INTERVAL '30 days',
        plan=$2,replies_limit=$3,bots_limit=$4,status='active' WHERE user_id=$1 RETURNING id`,
        [payment.user_id, plan.slice(8), replies, bots]);
      if (!updated.rowCount) await conn.query(`INSERT INTO chatbot_subscriptions
        (user_id,plan,replies_limit,bots_limit,replies_used,status,expires_at,period_starts_at)
        VALUES($1,$2,$3,$4,0,'active',NOW()+INTERVAL '30 days',NOW())`, [payment.user_id, plan.slice(8), replies, bots]);
    } else if (["ussd-starter", "ussd-growth", "ussd-enterprise"].includes(plan)) {
      const updated = await conn.query(`UPDATE ussd_subscriptions SET
        expires_at=CASE WHEN status='active' AND plan=$2 THEN GREATEST(COALESCE(expires_at,NOW()),NOW())
          ELSE NOW() END+INTERVAL '30 days',plan=$2,status='active'
        WHERE user_id=$1 RETURNING id`, [payment.user_id, plan.slice(5)]);
      if (!updated.rowCount) await conn.query(`INSERT INTO ussd_subscriptions(user_id,plan,status,expires_at)
        VALUES($1,$2,'active',NOW()+INTERVAL '30 days')`, [payment.user_id, plan.slice(5)]);
    } else if (plan === "domain-registration") {
      const details = payment.purchase_details;
      const orderId = details?.domainOrderId;
      if (!Number.isSafeInteger(orderId) || details?.category !== "domain") throw new Error("Invalid domain purchase");
      const domain = (await conn.query("SELECT * FROM domain_orders WHERE id=$1 AND user_id=$2 FOR UPDATE", [orderId, payment.user_id])).rows[0];
      if (!domain || domain.domain_name !== details.domainName || domain.years !== details.registrationYears ||
          cents(payment.amount) !== domain.price_paid_cents ||
          payment.currency !== "USD" || domain.pesapal_order_id !== trackingId) throw new Error("Domain purchase mismatch");
      // Registration is an external paid action and must run after COMMIT, never inside this transaction.
    } else if (["pro", "business"].includes(plan)) {
      if (!isFounder(account.email || "")) await conn.query("UPDATE users SET plan=$2,updated_at=NOW() WHERE id=$1", [payment.user_id, plan]);
      await conn.query(`UPDATE published_apps SET app_status='active',suspended_at=NULL,
        suspend_reason=NULL,updated_at=NOW() WHERE user_id=$1 AND app_status='suspended'
        AND suspend_reason='Free plan 30-day limit reached. Upgrade to keep your app live.'`, [payment.user_id]);
    } else {
      throw new Error("Unknown purchased package; manual review required");
    }
    await conn.query(`UPDATE payments SET status='completed',completed_at=COALESCE(completed_at,NOW()),pesapal_tracking_id=$2,
      payment_method=$3,confirmation_code=$4 WHERE id=$1`,
      [payment.id, trackingId, status.payment_method || null, status.confirmation_code || null]);
    await conn.query("COMMIT");
    return { payment, newlyCompleted: true };
  } catch (error) {
    await conn.query("ROLLBACK");
    throw error;
  } finally { conn.release(); }
}

/** A reversal never silently destroys access or financial history. It opens an
 * idempotent review, visible through the existing owned payment-status flow. */
export async function reviewPaymentReversal(pool: Pick<Pool, "connect">, merchantRef: string,
  trackingId: string, status: VerifiedPayment) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const payment = (await c.query("SELECT * FROM payments WHERE merchant_reference=$1 FOR UPDATE", [merchantRef])).rows[0];
    if (!payment) throw new Error("Payment not found");
    verifyPaymentIdentity(payment, trackingId, status);
    if (status.status_code !== 3) throw new Error("Not a reversal");
    await c.query(`INSERT INTO payment_reversal_reviews(payment_id,user_id,provider_status)
      VALUES($1,$2,3) ON CONFLICT(payment_id) DO NOTHING`, [payment.id, payment.user_id]);
    if (payment.status === "pending") await c.query("UPDATE payments SET status='failed' WHERE id=$1", [payment.id]);
    await c.query("COMMIT");
  } catch (error) { await c.query("ROLLBACK"); throw error; }
  finally { c.release(); }
}
