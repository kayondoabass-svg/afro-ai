import type { Pool } from "pg";
import { PRODUCT_RUNTIME_SCHEMA } from "./product-runtime-schema";

export const PAYMENT_SCHEMA = `
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('afro-payment-details'));
ALTER TABLE payments ADD COLUMN IF NOT EXISTS purchase_details JSONB;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP;
${PRODUCT_RUNTIME_SCHEMA}
CREATE UNIQUE INDEX IF NOT EXISTS payments_domain_order_unique
  ON payments ((purchase_details->>'domainOrderId'))
  WHERE purchase_details->>'category'='domain';
COMMIT;`;

export async function preparePaymentSchema(pool: Pick<Pool, "connect">) {
  const conn = await pool.connect();
  try {
    const ready = await conn.query(`SELECT count(*)::int AS count,
      to_regclass('payments_domain_order_unique') IS NOT NULL AS indexed FROM information_schema.columns
      WHERE table_schema=current_schema() AND table_name='payments' AND column_name IN
      ('purchase_details','completed_at','checkout_fingerprint','checkout_url','submission_state','checkout_claimed_at','checkout_key')`);
    const tables = await conn.query(`SELECT to_regclass('product_ai_operations') IS NOT NULL
      AND to_regclass('ussd_session_usage') IS NOT NULL
      AND to_regclass('payment_reversal_reviews') IS NOT NULL AS ready`);
    if (ready.rows[0]?.count !== 7 || !ready.rows[0]?.indexed || !tables.rows[0]?.ready) await conn.query(PAYMENT_SCHEMA);
  } catch {
    await conn.query("ROLLBACK").catch(() => {});
    throw new Error("Payment database setup failed; application is not ready.");
  } finally { conn.release(); }
}
