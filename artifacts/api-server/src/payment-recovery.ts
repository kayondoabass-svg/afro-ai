import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { creditCheckoutUrl } from "../shared/credit-checkout";
import { paymentProvider } from "./payment-provider";
import { ownerTransaction } from "./product-runtime";
import { ProductAccessError, PaymentNotSubmittedError } from "./product-policy";

type Purchase = {
  userId: string; plan: string; amount: string; currency: string; purchaseDetails: unknown;
};
type Order = Parameters<typeof paymentProvider.submitOrder>[0];
type Dependencies = { submitOrder: typeof paymentProvider.submitOrder };
const publicPayment = (p: any) => ({
  ...p, userId: p.user_id, purchaseDetails: p.purchase_details, merchantReference: p.merchant_reference,
});
/** Save once before network dispatch. No DB lock is held over a provider call. */
export async function recoverableCheckout(database: Pick<Pool, "connect">, purchase: Purchase,
  order: Omit<Order, "id">, key?: string, provider: Dependencies = paymentProvider) {
  if (key !== undefined && !/^[A-Za-z0-9_-]{16,100}$/.test(key))
    throw new ProductAccessError(400, "INVALID_CHECKOUT_KEY", "Invalid checkout request identifier.");
  const fingerprint = createHash("sha256").update(JSON.stringify([
    purchase.plan, purchase.amount, purchase.currency, purchase.purchaseDetails,
  ])).digest("hex");
  const claim = await ownerTransaction(database, purchase.userId, async c => {
    // Unknown dispatches never expire into an automatic second charge, even
    // after refreshing, changing currency, opening another tab or changing keys.
    const uncertain = (await c.query(`SELECT id FROM payments WHERE user_id=$1 AND status='pending'
      AND submission_state IN ('unknown','submitting') ORDER BY id DESC LIMIT 1`, [purchase.userId])).rows[0];
    if (uncertain) throw new ProductAccessError(409, "PAYMENT_VERIFICATION_REQUIRED",
      `Purchase ${uncertain.id} is awaiting provider verification. Do not pay again.`, uncertain.id);
    const keyed = key ? (await c.query(
      "SELECT * FROM payments WHERE user_id=$1 AND checkout_key=$2 ORDER BY id DESC LIMIT 1", [purchase.userId, key])).rows[0] : null;
    const existing = keyed || (await c.query(`SELECT * FROM payments WHERE user_id=$1
      AND checkout_fingerprint=$2 AND status='pending' ORDER BY id DESC LIMIT 1`,
      [purchase.userId, fingerprint])).rows[0];
    if (existing) {
      if (existing.checkout_fingerprint !== fingerprint)
        throw new ProductAccessError(409, "IDEMPOTENCY_CONFLICT", "This checkout identifier belongs to a different purchase.");
      if (existing.status === "pending" && existing.checkout_url && existing.pesapal_tracking_id)
        return { payment: existing, dispatch: false };
      throw new ProductAccessError(409, "PAYMENT_VERIFICATION_REQUIRED",
        `Check purchase ${existing.id} before starting another payment.`, existing.id);
    }
    const ref = `p-${randomUUID()}`; // Within Pesapal's 50-character reference limit.
    const payment = (await c.query(`INSERT INTO payments(user_id,plan,amount,currency,merchant_reference,status,
      purchase_details,checkout_fingerprint,checkout_key,checkout_claimed_at,submission_state)
      VALUES($1,$2,$3,$4,$5,'pending',$6,$7,$8,NOW(),'submitting') RETURNING *`,
      [purchase.userId, purchase.plan, purchase.amount, purchase.currency, ref, purchase.purchaseDetails, fingerprint, key ?? null])).rows[0];
    return { payment, dispatch: true };
  });
  if (!claim.dispatch) return { payment: publicPayment(claim.payment), order: {
    redirect_url: creditCheckoutUrl(claim.payment.checkout_url),
    order_tracking_id: claim.payment.pesapal_tracking_id, merchant_reference: claim.payment.merchant_reference,
  } };
  try {
    const response = await provider.submitOrder({ ...order, id: claim.payment.merchant_reference });
    const url = creditCheckoutUrl(response.redirect_url);
    if (!response.order_tracking_id || response.merchant_reference !== claim.payment.merchant_reference)
      throw new Error("Provider order identity mismatch");
    const c = await database.connect();
    try {
      await c.query(`UPDATE payments SET pesapal_tracking_id=$2,checkout_url=$3,submission_state='ready'
        WHERE id=$1`, [claim.payment.id, response.order_tracking_id, url]);
    } finally { c.release(); }
    return { payment: publicPayment(claim.payment), order: response };
  } catch (error) {
    const c = await database.connect();
    const rejected = error instanceof PaymentNotSubmittedError;
    try { await c.query(`UPDATE payments SET submission_state=$2::text,
      status=CASE WHEN $2::text='rejected' THEN 'failed' ELSE status END WHERE id=$1`,
      [claim.payment.id, rejected ? "rejected" : "unknown"]); }
    finally { c.release(); }
    if (rejected) throw new ProductAccessError(502, "PAYMENT_NOT_SUBMITTED",
      "The provider did not accept this order. No checkout was created. Check payment details or contact support.");
    throw new ProductAccessError(503, "PAYMENT_VERIFICATION_REQUIRED",
      `Purchase ${claim.payment.id} needs verification before another payment. No automatic resubmission was made.`, claim.payment.id);
  }
}
