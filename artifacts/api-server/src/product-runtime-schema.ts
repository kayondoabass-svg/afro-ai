/** Additive only: no historical entitlement or usage rows are rewritten. */
export const PRODUCT_RUNTIME_SCHEMA = `
CREATE TABLE IF NOT EXISTS product_ai_operations (
  id UUID PRIMARY KEY,
  user_id VARCHAR NOT NULL REFERENCES users(id),
  product VARCHAR NOT NULL CHECK(product IN ('chatbot','ussd')),
  operation_key VARCHAR(64) NOT NULL,
  state VARCHAR NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','completed','failed')),
  subscription_id INTEGER,
  period_start TIMESTAMP,
  wallet_cents INTEGER NOT NULL DEFAULT 0,
  usage_log_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id,product,operation_key)
);
CREATE TABLE IF NOT EXISTS ussd_session_usage (
  user_id VARCHAR NOT NULL REFERENCES users(id),
  app_id INTEGER NOT NULL,
  session_hash VARCHAR(64) NOT NULL,
  period_start TIMESTAMP NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(user_id,app_id,session_hash,period_start)
);
CREATE INDEX IF NOT EXISTS ussd_session_usage_owner_period ON ussd_session_usage(user_id,period_start);
CREATE TABLE IF NOT EXISTS payment_reversal_reviews (
  payment_id INTEGER PRIMARY KEY REFERENCES payments(id),
  user_id VARCHAR NOT NULL REFERENCES users(id),
  provider_status INTEGER NOT NULL,
  state VARCHAR NOT NULL DEFAULT 'needs_review',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS checkout_fingerprint VARCHAR(64);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS checkout_url TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS submission_state VARCHAR;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS checkout_claimed_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS checkout_key VARCHAR(100);
CREATE INDEX IF NOT EXISTS payments_checkout_resume ON payments(user_id,checkout_fingerprint,checkout_claimed_at);
`;
