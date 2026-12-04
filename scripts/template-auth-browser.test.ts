// @vitest-environment node
// Opt-in: AFRO_ISOLATED_BROWSER_TEST=1 pnpm exec vitest run scripts/template-auth-browser.test.ts
// This is a test process, NOT a second app service or a production login bypass.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import express from "express";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import bcrypt from "bcryptjs";
import * as schema from "@shared/schema";
import { users } from "@shared/models/auth";
import { conversations, messages } from "@shared/models/chat";
import { sqliteD1 } from "../artifacts/api-server/src/__tests__/helpers/sqlite-d1";
import { isolatedBrowser } from "./lib/isolated-browser";

const state = vi.hoisted(() => ({
  pool: null as any, db: null as any, auth: null as any, files: null as any,
}));
// Replace infrastructure bindings only. Password verification, Worker session
// issuance, bridge, authorization, ownership, Drizzle storage, template services,
// renderer, revision checks and SQLite file-command triggers remain real.
vi.mock("../artifacts/api-server/src/db", () => ({
  get pool() { return state.pool; }, get db() { return state.db; },
}));
vi.mock("../artifacts/api-server/src/d1", () => ({
  isD1Configured: () => true,
  d1Query: async (sql: string, params: unknown[] = [], databaseId?: string) => {
    const db = databaseId ? state.auth : state.files;
    const statement = db.prepare(sql).bind(...params);
    return /^\s*(SELECT|PRAGMA)/i.test(sql) || /\bRETURNING\b/i.test(sql)
      ? statement.all() : { results: [], ...(await statement.run()) };
  },
}));
vi.mock("../artifacts/api-server/src/app-management", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...actual, lockProject: async (id: number) => {
    const client = await state.pool.connect();
    await client.query("SELECT pg_advisory_lock($1::int,$2::int)", [72802, id]);
    return async () => {
      try { await client.query("SELECT pg_advisory_unlock($1::int,$2::int)", [72802, id]); }
      finally { client.release(); }
    };
  } };
});
vi.hoisted(() => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { clear() {} } });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { clear() {} } });
});

const enabled = process.env.AFRO_ISOLATED_BROWSER_TEST === "1";
const suite = enabled ? describe : describe.skip;
suite("dedicated account on isolated real auth and template storage", () => {
  const namespace = `template_browser_${randomUUID().replaceAll("-", "")}`;
  const owner = randomUUID(), other = randomUUID();
  const email = `${owner}@example.test`, password = randomBytes(32).toString("base64url");
  let admin: Pool, database: Pool, server: Server, origin: string;
  let browser: Awaited<ReturnType<typeof isolatedBrowser>>;
  const externalAttempts: string[] = [], exceptions: string[] = [], authStatuses: number[] = [];
  const nativeFetch = globalThis.fetch;
  const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
  beforeAll(async () => {
    if (!process.env.DATABASE_URL || process.env.CI) throw new Error("Run explicitly against development, never CI or production.");
    if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT === "1") throw new Error("Isolated browser tests cannot run in production.");
    // No data copied, no public fallback, no shared sequences, no destructive DDL
    // outside the unique test namespace. Existing development rows are untouched.
    admin = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${q(namespace)}`);
    database = new Pool({ connectionString: process.env.DATABASE_URL, max: 8, options: `-c search_path=${namespace},pg_catalog` });
    state.pool = database; state.db = drizzle(database, { schema });
    const dialect = new PgDialect();
    for (const table of [users, schema.projects, conversations, messages, schema.forms, schema.publishedApps]) {
      const config = getTableConfig(table);
      const columns = config.columns.map(column => {
        let def = `${q(column.name)} ${column.getSQLType()}`;
        if (column.primary) def += " PRIMARY KEY";
        else if (column.notNull) def += " NOT NULL";
        if (column.isUnique) def += " UNIQUE";
        if (column.default !== undefined) {
          const value = column.default;
          def += ` DEFAULT ${value && typeof value === "object" && "queryChunks" in value
            ? dialect.sqlToQuery(value as any).sql
            : typeof value === "string" ? `'${value.replaceAll("'", "''")}'`
            : typeof value === "object" ? `'${JSON.stringify(value)}'::jsonb`
            : String(value)}`;
        }
        return def;
      });
      await database.query(`CREATE TABLE ${q(config.name)} (${columns.join(",")})`);
    }
    // Empty image catalogue; no object storage or image delivery is exercised.
    await database.query("CREATE TABLE website_assets(id TEXT,user_id TEXT,conversation_id INTEGER,state TEXT,created_at TIMESTAMP)");
    await database.query("INSERT INTO users(id,email,first_name,email_verified,created_at) VALUES($1,$2,'Template Tester',now(),now()-interval '1 day'),($3,$4,'Other Tester',now(),now()-interval '1 day')",
      [owner, email, other, `${other}@example.test`]);
    await database.query("INSERT INTO forms(user_id,name,is_active) VALUES($1,'Contact our studio',true),($1,'Paused form',false),($2,'Private other form',true)", [owner, other]);
    state.auth = sqliteD1(); state.files = sqliteD1();
    state.auth.exec(readFileSync("cloudflare/schema.sql", "utf8"));
    state.auth.exec(readFileSync("cloudflare/migrations/0006_device_sessions.sql", "utf8"));
    const hash = await bcrypt.hash(password, 4);
    for (const [id, address] of [[owner, email], [other, `${other}@example.test`]]) {
      await state.auth.prepare("INSERT INTO users(id,email,password_hash,first_name,created_at,updated_at) VALUES(?,?,?,'Template Tester',0,0)").bind(id, address, hash).run();
    }
    for (const file of ["002_project_files.sql", "003_project_file_binary.sql"]) state.files.exec(readFileSync(`cloudflare/migrations/${file}`, "utf8"));
    vi.stubGlobal("crypto", webcrypto);
    vi.stubEnv("JWT_SECRET", randomBytes(48).toString("base64url"));
    // Fail closed: no Cloudflare, SES, Resend, R2, DNS or AI provider requests.
    // Only the explicit Turnstile provider fixture and loopback are allowed.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.href === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
        const valid = init?.body?.get("response") === "isolated-captcha-fixture";
        return new Response(JSON.stringify({ success: valid }), { status: 200 });
      }
      if (["127.0.0.1", "localhost"].includes(url.hostname)) return nativeFetch(input, init);
      externalAttempts.push(url.origin);
      throw new Error("Outbound networking is disabled in isolated verification.");
    });
    const [{ default: worker }, { cfAuthBridge }, { isAuthenticated }, { registerTemplateSiteRoutes },
      { getAppLibrary }, { authStorage }, { storage }, { reconcilePublishedProjects }] = await Promise.all([
      import("../cloudflare/src/index"),
      import("../artifacts/api-server/src/replit_integrations/auth/cfBridge"),
      import("../artifacts/api-server/src/replit_integrations/auth/replitAuth"),
      import("../artifacts/api-server/src/site-harness/routes"),
      import("../artifacts/api-server/src/app-management"),
      import("../artifacts/api-server/src/replit_integrations/auth/storage"),
      import("../artifacts/api-server/src/storage"),
      import("../artifacts/api-server/src/project-lifecycle"),
    ]);
    const app = express();
    app.use(express.json());
    app.use("/cf-auth", async (req, res, next) => {
      try {
        const response = await worker.fetch(new Request(origin + req.originalUrl, {
          method: req.method, headers: req.headers as Record<string, string>,
          ...(!["GET", "HEAD"].includes(req.method) ? { body: JSON.stringify(req.body) } : {}),
        }), { DB: state.auth, APP_URL: origin, COOKIE_DOMAIN: "localhost",
          JWT_SECRET: process.env.JWT_SECRET, TURNSTILE_SECRET_KEY: "isolated-provider-fixture" } as any, { waitUntil() {} } as any);
        if (req.originalUrl === "/cf-auth/login") authStatuses.push(response.status);
        response.headers.forEach((value, key) => { if (key !== "set-cookie") res.setHeader(key, value); });
        if (response.headers.getSetCookie().length) res.setHeader("set-cookie", response.headers.getSetCookie());
        res.status(response.status).send(Buffer.from(await response.arrayBuffer()));
      } catch (error) { next(error); }
    });
    app.use(cfAuthBridge());
    app.get("/api/auth/user", isAuthenticated, async (req: any, res) => { res.json(await authStorage.getUser(req.user.claims.sub)); });
    app.get("/api/forms", isAuthenticated, async (req: any, res) => { res.json(await storage.getFormsByUser(req.user.claims.sub)); });
    app.get("/api/app-library", isAuthenticated, async (req: any, res) => { res.json(await getAppLibrary(req.user.claims.sub)); });
    app.post("/api/projects/reconcile-published", isAuthenticated, async (req: any, res) => { res.json(await reconcilePublishedProjects(req.user.claims.sub)); });
    registerTemplateSiteRoutes(app);
    // Never fall through to another service for an unsupported API.
    app.use("/api", (_req, res) => { res.status(503).json({ error: "This service is disabled in isolated verification." }); });
    const publicDir = path.resolve("dist/public");
    if (!readFileSync(path.join(publicDir, "index.html"), "utf8").includes("<html")) throw new Error("Build the existing application before this test.");
    app.use(express.static(publicDir));
    app.get("/{*path}", (_req, res) => { res.sendFile(path.join(publicDir, "index.html")); });
    app.use((error: Error, _req: any, res: any, _next: any) => {
      exceptions.push(error.message);
      res.status(500).json({ error: "Isolated test request failed." });
    });
    server = await new Promise<Server>(resolve => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
    browser = await isolatedBrowser();
    browser.onEvent(message => {
      if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
      if (message.method === "Page.javascriptDialogOpening") void browser.send("Page.handleJavaScriptDialog", { accept: true });
      if (message.method === "Fetch.requestPaused") {
        const { requestId, request } = message.params;
        const url = new URL(request.url);
        if (url.hostname === "challenges.cloudflare.com" && url.pathname.endsWith("/api.js")) {
          const fixture = `window.turnstile={render:(el,o)=>{setTimeout(()=>{o.callback("isolated-captcha-fixture");window.__isolatedCaptchaReady=true},0);return "isolated"},reset:()=>{},remove:()=>{}};window.__turnstileReady?.();`;
          void browser.send("Fetch.fulfillRequest", { requestId, responseCode: 200,
            responseHeaders: [{ name: "Content-Type", value: "application/javascript" }], body: Buffer.from(fixture).toString("base64") });
        } else if (url.origin === origin || ["data:", "blob:"].includes(url.protocol)) {
          void browser.send("Fetch.continueRequest", { requestId });
        } else {
          // No third-party script, tracking, font or provider traffic.
          void browser.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
        }
      }
    });
    await browser.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
    state.auth?.close(); state.files?.close();
    await database?.end();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS ${q(namespace)} CASCADE`); await admin.end(); }
  }, 30_000);

  it("logs in normally, saves, reloads, reopens from My Apps, protects another owner and revokes logout", async () => {
    const { send, evaluate, click, fill, until } = browser;
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    expect((await fetch(origin + "/api/template-sites")).status).toBe(401);
    await send("Page.navigate", { url: origin + "/login" });
    await click('[data-testid="tab-login"]');
    await until(async () => {
      const details = await evaluate('({path:location.pathname,title:document.title,text:document.body?.innerText.slice(0,600),ready:!!document.querySelector(\'[data-testid="input-login-email"]\')})');
      if (details.ready) return true;
      if (exceptions.length || /not found|cannot get|javascript/i.test(details.text || "")) {
        throw new Error(`Login page failed: ${JSON.stringify(details)}; ${JSON.stringify(exceptions)}`);
      }
      return false;
    }, "login page").catch(async error => {
      throw new Error(`${error.message}: ${await evaluate('JSON.stringify({path:location.pathname,text:document.body?.innerText.slice(0,800)})')}; ${JSON.stringify(exceptions)}`);
    });
    if (await evaluate('!!document.querySelector(\'[data-testid="button-dismiss-pwa-banner"]\')')) await click('[data-testid="button-dismiss-pwa-banner"]');
    await fill('[data-testid="input-login-email"]', email);
    await fill('[data-testid="input-login-password"]', password);
    await until(() => evaluate("window.__isolatedCaptchaReady===true"), "explicit CAPTCHA provider fixture");
    await until(() => evaluate('!document.querySelector(\'[data-testid="button-login-submit"]\')?.disabled'), "login enabled");
    expect(await evaluate('document.querySelector(\'[data-testid="input-login-email"]\').form.checkValidity()')).toBe(true);
    await click('[data-testid="button-login-submit"]');
    await until(() => evaluate('fetch("/api/auth/user").then(async r=>r.ok&&(await r.json()).emailVerified!=null)'), "verified normal login")
      .catch(async error => { throw new Error(`${error.message}: auth statuses ${authStatuses}; errors ${JSON.stringify(exceptions)}; page ${await evaluate("document.body.innerText.slice(-600)")}`); });
    expect(state.auth.query("SELECT id FROM device_sessions WHERE revoked_at IS NULL")).toHaveLength(1);
    await send("Page.navigate", { url: origin + "/template-builder?starter=restaurant" });
    await fill('[data-testid="input-name"]', "Harbor Browser Studio");
    await fill('[data-testid="input-headline"]', "Saved with a real isolated session");
    await click('[data-testid="tab-more"]');
    await until(() => evaluate('!!document.querySelector(\'[data-testid="select-form"]\')'), "owned form picker");
    const formLabels = await evaluate('Array.from(document.querySelector(\'[data-testid="select-form"]\').options).map(o=>o.textContent)');
    expect(formLabels.join(" ")).toContain("Contact our studio");
    expect(formLabels.join(" ")).not.toContain("Private other form");
    expect(formLabels.join(" ")).not.toContain("Paused form");
    await evaluate('(()=>{const s=document.querySelector(\'[data-testid="select-form"]\');s.value="1";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await click('[data-testid="tab-style"]');
    await click('[data-testid="button-design-bold-studio"]');
    await evaluate('(()=>{const s=document.querySelector(\'[data-testid="select-hero-layout"]\');s.value="split";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await click('[data-testid="button-create-workspace"]');
    await until(async () => {
      const status = await evaluate('document.querySelector(\'[data-testid="status-save"]\')?.getAttribute("data-status")');
      if (status === "failed") throw new Error("The create request did not confirm persistence.");
      return status === "saved";
    }, "confirmed saved").catch(async error => {
      throw new Error(`${error.message}; page ${await evaluate('document.body.innerText.slice(0,1400)')}; ${JSON.stringify(exceptions)}`);
    });
    const firstUrl = await evaluate("location.href");
    expect(firstUrl).toContain("site=");
    await send("Page.reload");
    await until(() => evaluate('document.querySelector(\'[data-testid="input-headline"]\')?.value==="Saved with a real isolated session"'), "reload source parity");
    await click('[data-testid="tab-style"]');
    expect(await evaluate('document.querySelector(\'[data-testid="select-hero-layout"]\').value')).toBe("split");
    expect(await evaluate('document.querySelector(\'[data-testid="select-feature-layout"]\').value')).toBe("bento");
    const list = await evaluate('fetch("/api/template-sites").then(r=>r.json())');
    expect(list).toHaveLength(1);
    const id = list[0].conversationId;
    const saved = await evaluate(`fetch("/api/conversations/${id}/template-site").then(r=>r.json())`);
    expect(JSON.parse(saved.manifestJson)).toMatchObject({ designStyle: "bold", heroLayout: "split", featureLayout: "bento", formId: 1 });
    expect(saved.html).toContain('data-hero-layout="split"');
    expect(saved.html).toContain('data-design-style="bold"');
    await send("Page.navigate", { url: origin + "/my-apps" });
    await click(`[data-testid="button-open-build-project-${list[0].projectId}"]`);
    await until(() => evaluate('document.querySelector(\'[data-testid="input-headline"]\')?.value==="Saved with a real isolated session"'), "My Apps reopen");
    expect(await evaluate("location.href")).toContain(`site=${id}`);
    await click('[data-testid="tab-style"]');
    expect(await evaluate('document.querySelector(\'[data-testid="select-design-style"]\').value')).toBe("bold");
    await click('[data-testid="tab-content"]');
    await fill('[data-testid="input-headline"]', "Updated in the same workspace");
    await click('[data-testid="button-save"]');
    await until(() => evaluate('document.querySelector(\'[data-testid="status-save"]\')?.getAttribute("data-status")==="saved"'), "resave");
    expect((await database.query("SELECT id FROM projects")).rows).toHaveLength(1);
    expect((await database.query("SELECT id FROM conversations")).rows).toHaveLength(1);
    expect(state.files.query("SELECT content FROM project_files WHERE path='index.html'")[0].content).toContain("Updated in the same workspace");
    // Normal login for a second owned fixture, not forged cookies or headers.
    const loginResponse = await fetch(origin + "/cf-auth/login", { method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email: `${other}@example.test`, password, turnstileToken: "isolated-captcha-fixture" }) });
    expect(loginResponse.status).toBe(200);
    const cookie = loginResponse.headers.getSetCookie().find(value => !value.includes("Max-Age=0"))!.split(";")[0];
    expect((await fetch(`${origin}/api/conversations/${id}/template-site`, { headers: { Cookie: cookie } })).status).toBe(404);
    expect((await fetch(`${origin}/api/conversations/${id}/template-site/export`, { headers: { Cookie: cookie } })).status).toBe(404);
    await evaluate('fetch("/cf-auth/logout",{method:"POST"}).then(r=>{if(!r.ok)throw Error("Logout failed")})');
    expect(await evaluate('fetch("/api/template-sites").then(r=>r.status)')).toBe(401);
    expect(externalAttempts).toEqual([]);
    expect(exceptions).toEqual([]);
  }, 120_000);
});
