// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import worker from "../../cloudflare/src/index";
import { emailLimitKey } from "../../shared/email-limit-key";
import { sqliteD1 } from "./helpers/sqlite-d1";

let db: ReturnType<typeof sqliteD1>;
let sent: string[];
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  db = sqliteD1();
  db.exec(readFileSync("cloudflare/schema.sql", "utf8"));
  for (const file of ["0007_tenant_auth.sql", "0010_tenant_mail_status.sql", "0011_confirmation_callbacks.sql"])
    db.exec(readFileSync("cloudflare/migrations/" + file, "utf8"));
  db.exec(`INSERT INTO tenants(id,slug,name,allowed_origins,created_at,updated_at) VALUES
    ('a','alpha','Alpha','[]',0,0),('b','beta','Beta','[]',0,0)`);
  sent = [];
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    sent.push(JSON.parse(String(init?.body)).to);
    return Response.json({ id: "mock-mail" });
  });
});
afterEach(() => { db.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const signup = (email: string, slug = "alpha", ip = "1.1.1.1") => worker.fetch(
  new Request(`https://afroaigroup.com/cf-auth/t/${slug}/signup`, { method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ email, password: "Long-password-for-new-signup!" }) }),
  { DB: db, JWT_SECRET: "isolated-test-signing-secret", APP_URL: "https://afroaigroup.com", RESEND_API_KEY: "mock-only" } as any,
  { waitUntil() {} } as any);

it("strips only a +tag, and only for limit keys", () => {
  expect(emailLimitKey(" Name+One@Example.test ")).toBe("name@example.test");
  expect(emailLimitKey("first.last@example.test")).toBe("first.last@example.test");
  expect(emailLimitKey("+only@example.test")).toBe("+only@example.test");
});
it("keeps aliases as separate accounts but shares the sending allowance per project", async () => {
  for (let i = 0; i < 5; i++) expect((await signup(`p+${i}@example.test`, "alpha", "2.2.2." + i)).status).toBe(200);
  expect((await signup("p+6@example.test", "alpha", "9.9.9.9")).status).toBe(429);
  expect(sent).toEqual([0, 1, 2, 3, 4].map(i => `p+${i}@example.test`));
  expect(db.query("SELECT id FROM users WHERE tenant_id='a'")).toHaveLength(5);
  expect((await signup("p+6@example.test", "beta", "9.9.9.9")).status).toBe(200);
});
