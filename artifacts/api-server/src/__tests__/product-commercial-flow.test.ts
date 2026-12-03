// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { PAYMENT_SCHEMA } from "../payment-schema";
import { reserveProductAi, finishProductAi, admitUssdSession } from "../product-runtime";
import { recoverableCheckout } from "../payment-recovery";
import { reviewPaymentReversal, settlePayment } from "../payment-settlement";
import { PaymentNotSubmittedError } from "../product-policy";

// Isolated search_path and tables: never enqueue real customer mail or payments.
const suite = process.env.DATABASE_URL && !process.env.CI &&
  process.env.DATABASE_URL !== "postgres://test:test@localhost:5432/test" ? describe : describe.skip;
suite("product purchase, quota and payment recovery", () => {
  const schema = `product_test_${randomUUID().replaceAll("-", "")}`;
  let admin: Pool, database: Pool;
  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    database = new Pool({ connectionString: process.env.DATABASE_URL, max: 8, options: `-c search_path=${schema}` });
    await database.query(`
      CREATE TABLE users(id VARCHAR PRIMARY KEY,email TEXT,plan TEXT NOT NULL DEFAULT 'starter',
        payg_balance INTEGER NOT NULL DEFAULT 0,payg_spent INTEGER NOT NULL DEFAULT 0,payg_limit INTEGER NOT NULL DEFAULT 1000);
      CREATE TABLE payments(id SERIAL PRIMARY KEY,user_id VARCHAR,plan TEXT,amount NUMERIC,currency TEXT,
        merchant_reference TEXT UNIQUE,pesapal_tracking_id TEXT,status TEXT,completed_at TIMESTAMP,
        payment_method TEXT,confirmation_code TEXT,purchase_details JSONB);
      CREATE TABLE usage_logs(id SERIAL PRIMARY KEY,user_id VARCHAR,kind TEXT,model TEXT,tokens_used INTEGER,
        cost_cents INTEGER,conversation_id INTEGER,created_at TIMESTAMP DEFAULT NOW());
      CREATE TABLE chatbot_subscriptions(id SERIAL PRIMARY KEY,user_id VARCHAR,plan TEXT,replies_limit INTEGER,
        bots_limit INTEGER,replies_used INTEGER,status TEXT,activated_at TIMESTAMP DEFAULT NOW(),
        period_starts_at TIMESTAMP DEFAULT NOW(),expires_at TIMESTAMP,created_at TIMESTAMP DEFAULT NOW());
      CREATE TABLE ussd_subscriptions(id SERIAL PRIMARY KEY,user_id VARCHAR,plan TEXT,status TEXT,
        activated_at TIMESTAMP DEFAULT NOW(),expires_at TIMESTAMP,created_at TIMESTAMP DEFAULT NOW());
      CREATE TABLE ussd_apps(id SERIAL PRIMARY KEY,user_id VARCHAR,is_active BOOLEAN,sessions_used INTEGER DEFAULT 0);
      CREATE TABLE published_apps(id SERIAL PRIMARY KEY,user_id VARCHAR,app_status TEXT,suspended_at TIMESTAMP,
        suspend_reason TEXT,updated_at TIMESTAMP);
      CREATE TABLE domain_orders(id SERIAL PRIMARY KEY,user_id VARCHAR,domain_name TEXT,years INTEGER,
        price_paid_cents INTEGER,pesapal_order_id TEXT,status TEXT);
      CREATE TABLE activity_logs(id SERIAL PRIMARY KEY,user_id VARCHAR,event_type TEXT,metadata JSONB);
    `);
    await database.query(PAYMENT_SCHEMA);
  });
  afterAll(async () => {
    await database?.end();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.end(); }
  });
  beforeEach(async () => {
    await database.query(`TRUNCATE product_ai_operations,ussd_session_usage,payment_reversal_reviews,
      users,payments,usage_logs,chatbot_subscriptions,ussd_subscriptions,ussd_apps,
      published_apps,domain_orders,activity_logs RESTART IDENTITY CASCADE`);
    await database.query("INSERT INTO users(id,email,payg_balance) VALUES('owner','owner@example.invalid',20),('other','other@example.invalid',0)");
  });
  it("activates Agency once, preserves purchased duration and rejects duplicate settlement", async () => {
    await database.query(`INSERT INTO payments(user_id,plan,amount,currency,merchant_reference,pesapal_tracking_id,status)
      VALUES('owner','chatbot-agency',99,'USD','agency-order','track','pending')`);
    const result = await Promise.all(Array.from({ length: 3 }, () =>
      settlePayment(database, "agency-order", "track",
        { status_code: 1, merchant_reference: "agency-order", amount: 99, currency: "USD" }, () => false)));
    expect(result.filter(r => r.newlyCompleted)).toHaveLength(1);
    const sub = (await database.query("SELECT plan,expires_at FROM chatbot_subscriptions")).rows[0];
    expect(sub.plan).toBe("agency");
    expect(sub.expires_at.getTime() - Date.now()).toBeGreaterThan(29 * 86400000);
    await expect(reserveProductAi(database, "owner", "chatbot", "reply-one")).resolves.toHaveProperty("id");
  });
  it("reserves the last chatbot reply once and refunds a failed usable result", async () => {
    await database.query(`INSERT INTO chatbot_subscriptions(user_id,plan,replies_limit,bots_limit,replies_used,status,expires_at)
      VALUES('owner','starter',1,1,0,'active',NOW()+INTERVAL '1 day')`);
    const attempts = await Promise.allSettled(Array.from({ length: 4 }, (_, i) =>
      reserveProductAi(database, "owner", "chatbot", `request-${i}`)));
    expect(attempts.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const op = attempts.find(r => r.status === "fulfilled") as PromiseFulfilledResult<{ id: string }>;
    await finishProductAi(database, "owner", op.value.id, false);
    expect((await database.query("SELECT replies_used FROM chatbot_subscriptions")).rows[0].replies_used).toBe(0);
    expect((await database.query("SELECT count(*)::int AS n FROM usage_logs WHERE cost_cents<>0")).rows[0].n).toBe(0);
    await expect(reserveProductAi(database, "owner", "chatbot", "another-request")).resolves.toHaveProperty("id");
  });
  it("requires an active USSD package and reserves wallet credit only once", async () => {
    await database.query(`INSERT INTO ussd_subscriptions(user_id,plan,status,expires_at)
      VALUES('owner','starter','active',NOW()-INTERVAL '1 second')`);
    await expect(reserveProductAi(database, "owner", "ussd", "session-q")).rejects.toMatchObject({ code: "SUBSCRIPTION_REQUIRED" });
    await database.query("UPDATE ussd_subscriptions SET expires_at=NOW()+INTERVAL '1 day'");
    const op = await reserveProductAi(database, "owner", "ussd", "session-q");
    expect((await database.query("SELECT payg_balance FROM users WHERE id='owner'")).rows[0].payg_balance).toBe(18);
    await expect(reserveProductAi(database, "owner", "ussd", "session-q")).rejects.toMatchObject({ code: "OPERATION_ALREADY_SUBMITTED" });
    await finishProductAi(database, "owner", op.id, false);
    await finishProductAi(database, "owner", op.id, false);
    expect((await database.query("SELECT payg_balance FROM users WHERE id='owner'")).rows[0].payg_balance).toBe(20);
  });
  it("counts one session across menu steps and rejects expired access", async () => {
    await database.query(`INSERT INTO ussd_subscriptions(user_id,plan,status,expires_at)
      VALUES('owner','starter','active',NOW()+INTERVAL '1 day')`);
    await database.query("INSERT INTO ussd_apps(id,user_id,is_active) VALUES(1,'owner',true)");
    await Promise.all(Array.from({ length: 5 }, () =>
      admitUssdSession(database, "owner", 1, "gateway-session", "15550000000")));
    expect((await database.query("SELECT sessions_used FROM ussd_apps WHERE id=1")).rows[0].sessions_used).toBe(1);
    await database.query("UPDATE ussd_subscriptions SET expires_at=NOW()-INTERVAL '1 second'");
    await expect(admitUssdSession(database, "owner", 1, "next-session", "15550000000"))
      .rejects.toMatchObject({ code: "SUBSCRIPTION_REQUIRED" });
  });
  it("enforces the monthly distinct-session cap without blocking admitted sessions", async () => {
    await database.query(`INSERT INTO ussd_subscriptions(user_id,plan,status,activated_at,expires_at)
      VALUES('owner','starter','active',NOW(),NOW()+INTERVAL '30 days')`);
    await database.query("INSERT INTO ussd_apps(id,user_id,is_active) VALUES(1,'owner',true)");
    await admitUssdSession(database, "owner", 1, "already-admitted", "15550000000");
    await database.query(`INSERT INTO ussd_session_usage(user_id,app_id,session_hash,period_start)
      SELECT 'owner',1,n::text,period_start FROM ussd_session_usage CROSS JOIN generate_series(1,499) n`);
    await expect(admitUssdSession(database, "owner", 1, "new-over-limit", "15550000000"))
      .rejects.toMatchObject({ code: "SESSION_LIMIT_REACHED" });
    await expect(admitUssdSession(database, "owner", 1, "already-admitted", "15550000000")).resolves.toBeUndefined();
  });
  it("does not overspend a two-cent wallet under simultaneous different requests", async () => {
    await database.query("UPDATE users SET payg_balance=2 WHERE id='owner'");
    await database.query(`INSERT INTO ussd_subscriptions(user_id,plan,status,expires_at)
      VALUES('owner','starter','active',NOW()+INTERVAL '1 day')`);
    const attempts = await Promise.allSettled(Array.from({ length: 5 }, (_, i) =>
      reserveProductAi(database, "owner", "ussd", `distinct-${i}`)));
    expect(attempts.filter(a => a.status === "fulfilled")).toHaveLength(1);
    expect((await database.query("SELECT payg_balance FROM users WHERE id='owner'")).rows[0].payg_balance).toBe(0);
  });
  it("keeps free legacy widgets within the existing account allowance", async () => {
    await database.query(`INSERT INTO usage_logs(user_id,kind,model,tokens_used,cost_cents)
      SELECT 'owner','chat','test',0,0 FROM generate_series(1,10000)`);
    await expect(reserveProductAi(database, "owner", "chatbot", "free-over-limit"))
      .rejects.toMatchObject({ code: "DAILY_QUOTA_REACHED" });
  });
  it("returns one checkout under parallel requests; changed payloads and unknown submission fail closed", async () => {
    const provider = { submitOrder: vi.fn(async ({ id }: { id: string }) => ({
      redirect_url: "https://pay.pesapal.com/checkout", order_tracking_id: "tracking", merchant_reference: id,
    })) } as any;
    const args: any = { userId: "owner", plan: "ussd-starter", amount: "29", currency: "USD",
      purchaseDetails: { category: "ussd" } };
    const order: any = { currency: "USD", amount: 29, description: "USSD",
      callback_url: "https://example.invalid/callback", notification_id: "ipn", billing_address: { email_address: "owner@example.invalid" } };
    const results = await Promise.allSettled(Array.from({ length: 3 }, () =>
      recoverableCheckout(database, args, order, "checkout-request-one", provider)));
    expect(provider.submitOrder).toHaveBeenCalledTimes(1);
    expect(results.some(r => r.status === "fulfilled")).toBe(true);
    await expect(recoverableCheckout(database, args, order, "checkout-request-one", provider))
      .resolves.toHaveProperty("order.order_tracking_id", "tracking");
    await expect(recoverableCheckout(database, { ...args, amount: "79" }, order, "checkout-request-one", provider))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    const failed = { submitOrder: vi.fn(async () => { throw new Error("timeout"); }) } as any;
    await expect(recoverableCheckout(database, { ...args, plan: "ussd-growth" }, order, "checkout-request-two", failed))
      .rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_REQUIRED" });
    expect((await database.query("SELECT submission_state FROM payments WHERE checkout_key='checkout-request-two'")).rows[0].submission_state).toBe("unknown");
    await database.query("UPDATE payments SET checkout_claimed_at=NOW()-INTERVAL '3 days' WHERE checkout_key='checkout-request-two'");
    await expect(recoverableCheckout(database, { ...args, plan: "ussd-enterprise", currency: "KES" }, order, "another-new-key-abc", failed))
      .rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_REQUIRED" });
    expect(failed.submitOrder).toHaveBeenCalledTimes(1);
  });
  it("opens only one review after a verified completed payment reverses", async () => {
    await database.query(`INSERT INTO payments(user_id,plan,amount,currency,merchant_reference,pesapal_tracking_id,status)
      VALUES('owner','ussd-starter',29,'USD','reversed','track','completed')`);
    const status = { status_code: 3, merchant_reference: "reversed", amount: 29, currency: "USD" };
    await reviewPaymentReversal(database, "reversed", "track", status);
    await reviewPaymentReversal(database, "reversed", "track", status);
    expect((await database.query("SELECT count(*)::int AS n FROM payment_reversal_reviews")).rows[0].n).toBe(1);
    expect((await database.query("SELECT status FROM payments")).rows[0].status).toBe("completed");
    await expect(reviewPaymentReversal(database, "reversed", "other-track", status)).rejects.toThrow();
  });
  it("does not leave a definitely rejected order blocking all future purchases", async () => {
    const rejected = { submitOrder: vi.fn(async () => { throw new PaymentNotSubmittedError("rejected"); }) } as any;
    const purchase = { userId: "owner", plan: "ussd-starter", amount: "29", currency: "USD", purchaseDetails: {} };
    const order: any = { currency: "USD", amount: 29 };
    await expect(recoverableCheckout(database, purchase, order, undefined, rejected))
      .rejects.toMatchObject({ code: "PAYMENT_NOT_SUBMITTED" });
    expect((await database.query("SELECT status,submission_state FROM payments")).rows[0])
      .toEqual({ status: "failed", submission_state: "rejected" });
    await expect(recoverableCheckout(database, purchase, order, undefined, rejected))
      .rejects.toMatchObject({ code: "PAYMENT_NOT_SUBMITTED" });
    expect(rejected.submitOrder).toHaveBeenCalledTimes(2);
  });
});
