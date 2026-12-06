// @vitest-environment node
// Opt-in: AFRO_ISOLATED_BROWSER_TEST=1 pnpm exec vitest run scripts/template-auth-browser.test.ts
// This is a test process, NOT a second app service or a production login bypass.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Server } from "node:http";
import express from "express";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import bcrypt from "bcryptjs";
import * as schema from "@shared/schema";
import { users } from "@shared/models/auth";
import { appVersions, conversations, messages } from "@shared/models/chat";
import { sqliteD1 } from "../artifacts/api-server/src/__tests__/helpers/sqlite-d1";
import { isolatedBrowser } from "./lib/isolated-browser";

const state = vi.hoisted(() => ({
  pool: null as any, db: null as any, auth: null as any, files: null as any,
  ai: [] as string[], dns: [] as string[], mail: [] as { kind: string; to: string }[], refused: [] as string[],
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
  // Same advisory-lock contract as the application, bound to the isolated pool.
  const lockPublishedApp = async (id: number, namespace = 72801) => {
    const client = await state.pool.connect();
    try { await client.query("SELECT pg_advisory_lock($1::int,$2::int)", [namespace, id]); }
    catch (error) { client.release(); throw error; }
    const unlock: any = async () => {
      try { await client.query("SELECT pg_advisory_unlock($1::int,$2::int)", [namespace, id]); }
      finally { client.release(); }
    };
    unlock.lockApp = async (appId: number) => {
      await client.query("SELECT pg_advisory_lock($1::int,$2::int)", [72801, appId]);
      return async () => { await client.query("SELECT pg_advisory_unlock($1::int,$2::int)", [72801, appId]); };
    };
    return unlock;
  };
  return { ...actual, lockPublishedApp, lockProject: (id: number) => lockPublishedApp(id, 72802) };
});
// Explicit provider fixtures. Quota, job budget, suggestion validation, revision
// checks, the publisher, ownership and version snapshots remain real. No model
// request, DNS change, object upload or email leaves this process.
vi.mock("../artifacts/api-server/src/ai-chat-provider", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...actual, aiChatComplete: async (opts: any) => {
    const { instruction, document } = JSON.parse(opts.messages.at(-1).content);
    state.ai.push(instruction);
    const proposed = /protected/i.test(instruction)
      ? { ...document, formId: 3 } // another account's form: the server must refuse it
      : { ...document, headline: "Reviewed AI suggestion applied" };
    return { text: JSON.stringify(proposed), provider: "isolated-fixture", model: "isolated-fixture", promptTokens: 120, completionTokens: 80 };
  } };
});
function refuseAll(actual: Record<string, unknown>, service: string) {
  return Object.fromEntries(Object.keys(actual).map(key => [key, typeof actual[key] !== "function" ? actual[key] : async () => {
    state.refused.push(`${service}:${key}`);
    throw new Error(`${service} is disabled in isolated verification.`);
  }]));
}
vi.mock("../artifacts/api-server/src/r2", async importOriginal => ({
  // Development has real object-storage credentials: report it unconfigured and refuse every call.
  ...refuseAll(await importOriginal<any>(), "Object storage"), isR2Configured: () => false,
}));
vi.mock("../artifacts/api-server/src/cloudflare", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...refuseAll(actual, "DNS"), isValidSubdomain: actual.isValidSubdomain, getPublishedUrl: actual.getPublishedUrl,
    createSubdomainRecord: async (subdomain: string) => { state.dns.push(subdomain); return "isolated-dns-fixture"; } };
});
vi.mock("../artifacts/api-server/src/mailer", async importOriginal => {
  const actual = await importOriginal<any>();
  return Object.fromEntries(Object.keys(actual).map(key => [key, typeof actual[key] !== "function" ? actual[key]
    : async (to: string) => { state.mail.push({ kind: key, to }); return true; }]));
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
  let siteId = 0, projectId = 0;
  let liveBytes: (html: string, title: string) => string;
  const liveSubdomain = `harbor-${randomBytes(4).toString("hex")}`;
  let serviceAccountChecks = 0;
  const liveUrl = `https://${liveSubdomain}.afroaigroup.com`;
  const saveStatus = () => browser.evaluate('document.querySelector(\'[data-testid="status-save"]\')?.getAttribute("data-status")');
  const headline = () => browser.evaluate('document.querySelector(\'[data-testid="input-headline"]\')?.value');
  const exists = (testId: string) => browser.evaluate(`!!document.querySelector('[data-testid="${testId}"]')`);
  const savedDocument = () => browser.evaluate(`fetch("/api/conversations/${siteId}/template-site").then(r=>r.json())`);
  const storedHtml = () => state.files.query("SELECT content FROM project_files WHERE path='index.html'")[0].content as string;
  const liveSites = async () => (await database.query("SELECT id,user_id,subdomain,title,html_content,app_status,cloudflare_dns_record_id FROM published_apps ORDER BY id")).rows;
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
    for (const table of [users, schema.projects, conversations, messages, schema.forms, schema.publishedApps,
      schema.publishedAppVersions, appVersions, schema.usageLogs, schema.activityLogs]) {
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
      await state.auth.prepare("INSERT INTO users(id,email,password_hash,first_name,email_verified,created_at,updated_at) VALUES(?,?,?,'Template Tester',1,0,0)").bind(id, address, hash).run();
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
      { getAppLibrary }, { authStorage }, { storage }, { reconcilePublishedProjects }, { registerPublishRoute },
      { sanitizeKeyoImpersonation }, { applyCustomerPublishName }] = await Promise.all([
      import("../cloudflare/src/index"),
      import("../artifacts/api-server/src/replit_integrations/auth/cfBridge"),
      import("../artifacts/api-server/src/replit_integrations/auth/replitAuth"),
      import("../artifacts/api-server/src/site-harness/routes"),
      import("../artifacts/api-server/src/app-management"),
      import("../artifacts/api-server/src/replit_integrations/auth/storage"),
      import("../artifacts/api-server/src/storage"),
      import("../artifacts/api-server/src/project-lifecycle"),
      import("../artifacts/api-server/src/publish-route"),
      import("../artifacts/api-server/src/security"),
      import("../artifacts/api-server/src/customer-branding"),
    ]);
    // The publisher's own naming and attribution clean-up, applied to the saved source.
    liveBytes = (html, title) => sanitizeKeyoImpersonation(applyCustomerPublishName(html, title));
    const app = express();
    app.use(express.json({ limit: "50mb" })); // same request-size limit as the application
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
    const { chatStorage } = await import("../artifacts/api-server/src/replit_integrations/chat/storage");
    app.get("/api/conversations", isAuthenticated, async (req: any, res) => {
      res.json(await chatStorage.getConversationsByUser(req.user.claims.sub));
    });
    app.get("/api/conversations/:id", isAuthenticated, async (req: any, res) => {
      const conversation = await chatStorage.getConversation(Number(req.params.id));
      if (!conversation || conversation.userId !== req.user.claims.sub) { res.sendStatus(404); return; }
      res.json({ ...conversation, messages: await chatStorage.getMessagesByConversation(conversation.id) });
    });
    // Explicit read-only UI fixtures for unavailable services and empty optional
    // tooling. Auth/session/ownership and saved conversation reads remain real.
    app.get("/api/chat/products/connection", isAuthenticated, (_req, res) => {
      serviceAccountChecks++;
      res.status(503).json({ error: "Service actions are unavailable. Inspect saved actions before submitting another request." });
    });
    app.get("/api/conversations/:id/:tool", isAuthenticated, async (req: any, res, next) => {
      const conversation = await chatStorage.getConversation(Number(req.params.id));
      if (!conversation || conversation.userId !== req.user.claims.sub) { res.sendStatus(404); return; }
      if (req.params.tool === "versions") { res.json([]); return; }
      if (req.params.tool === "project-proposal") { res.json(null); return; }
      if (req.params.tool === "product-actions") { res.json({ turns: [], operations: [] }); return; }
      next();
    });
    app.get("/api/conversations/:id/workbench/:tool", isAuthenticated, async (req: any, res) => {
      const conversation = await chatStorage.getConversation(Number(req.params.id));
      if (!conversation || conversation.userId !== req.user.claims.sub) { res.sendStatus(404); return; }
      if (req.params.tool === "events") {
        res.setHeader("Content-Type", "text/event-stream");
        res.flushHeaders(); res.write(": isolated empty activity stream\n\n"); return;
      }
      res.json(req.params.tool === "visual-audit" ? { capability: { enabled: false }, runs: [] }
        : req.params.tool === "activity" ? { items: [], hasMore: false } : { items: [] });
    });
    app.get("/api/d1/project-files", isAuthenticated, async (req: any, res) => {
      const conversation = await chatStorage.getConversation(Number(req.query.conversationId));
      if (!conversation || conversation.userId !== req.user.claims.sub) { res.sendStatus(404); return; }
      res.json([]);
    });
    app.get("/api/published-apps", isAuthenticated, async (req: any, res) => {
      res.json(await storage.getPublishedAppsByUser(req.user.claims.sub));
    });
    app.get("/api/app-library", isAuthenticated, async (req: any, res) => { res.json(await getAppLibrary(req.user.claims.sub)); });
    app.post("/api/projects/reconcile-published", isAuthenticated, async (req: any, res) => { res.json(await reconcilePublishedProjects(req.user.claims.sub)); });
    registerTemplateSiteRoutes(app);
    registerPublishRoute(app);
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

  it("logs in normally, saves, reloads and reopens the same project from My Apps", async () => {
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
    const id = siteId = list[0].conversationId;
    projectId = list[0].projectId;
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
    expect(storedHtml()).toContain("Updated in the same workspace");
    expect(exceptions).toEqual([]);
  }, 120_000);

  it("reviews an AI suggestion on the same saved project and changes nothing until the owner applies and saves", async () => {
    const { evaluate, click, fill, until } = browser;
    expect(siteId).toBeGreaterThan(0);
    const revision = (await savedDocument()).revision;
    const propose = (expectedRevision: string) => evaluate(`fetch("/api/conversations/${siteId}/template-site/proposal",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({instruction:"Make the headline friendlier",expectedRevision:${JSON.stringify(expectedRevision)}})}).then(r=>r.status)`);
    // A stale revision is refused before anything is sent to a provider.
    expect(await propose("stale-revision")).toBe(409);
    expect(state.ai).toEqual([]);
    await evaluate('document.querySelector(\'[data-testid="panel-ai-suggest"]\').open=true');
    // The provider fixture answers with another account's form: the server refuses it.
    await fill('[data-testid="input-ai-instruction"]', "Change a protected setting");
    await click('[data-testid="button-ai-suggest"]');
    await until(() => exists("text-ai-error"), "protected suggestion refused");
    expect(await exists("panel-ai-review")).toBe(false);
    expect(await headline()).toBe("Updated in the same workspace");
    expect(await saveStatus()).toBe("saved");
    // A valid suggestion is only a proposal: reviewed first, never saved by the request.
    await fill('[data-testid="input-ai-instruction"]', "Make the headline friendlier");
    await click('[data-testid="button-ai-suggest"]');
    await until(() => exists("panel-ai-review"), "suggestion offered for review");
    const review = await evaluate('document.querySelector(\'[data-testid="panel-ai-review"]\').innerText');
    expect(review).toContain("Updated in the same workspace");
    expect(review).toContain("Reviewed AI suggestion applied");
    expect(await headline()).toBe("Updated in the same workspace");
    expect(storedHtml()).not.toContain("Reviewed AI suggestion applied");
    await click('[data-testid="button-ai-reject"]');
    expect(await exists("panel-ai-review")).toBe(false);
    expect(await headline()).toBe("Updated in the same workspace");
    expect(await saveStatus()).toBe("saved");
    // Ask again, apply: the draft changes, the saved source does not until Save.
    await click('[data-testid="button-ai-suggest"]');
    await until(() => exists("panel-ai-review"), "second suggestion offered for review");
    await click('[data-testid="button-ai-apply"]');
    await until(async () => (await headline()) === "Reviewed AI suggestion applied", "suggestion applied to the draft");
    expect(await saveStatus()).toBe("unsaved");
    expect(storedHtml()).not.toContain("Reviewed AI suggestion applied");
    expect((await savedDocument()).revision).toBe(revision);
    await click('[data-testid="button-save"]');
    await until(async () => (await saveStatus()) === "saved", "applied suggestion saved");
    expect(storedHtml()).toContain("Reviewed AI suggestion applied");
    const saved = await savedDocument();
    expect(saved.revision).not.toBe(revision);
    // Unrelated owner choices survive the suggestion.
    expect(JSON.parse(saved.manifestJson)).toMatchObject({ name: "Harbor Browser Studio", designStyle: "bold", heroLayout: "split", formId: 1 });
    expect((await database.query("SELECT id FROM projects")).rows).toHaveLength(1);
    expect((await database.query("SELECT id FROM conversations")).rows).toHaveLength(1);
    // Three fixture calls, each metered by the existing quota and job budget.
    expect(state.ai).toEqual(["Change a protected setting", "Make the headline friendlier", "Make the headline friendlier"]);
    expect((await database.query("SELECT kind FROM usage_logs WHERE user_id=$1", [owner])).rows).toHaveLength(3);
    const budgets = (await database.query("SELECT content FROM messages WHERE role='workbench-budget' ORDER BY id")).rows.map(row => JSON.parse(row.content).status);
    expect(budgets).toEqual(["released", "settled", "settled"]);
    expect(externalAttempts).toEqual([]);
    expect(exceptions).toEqual([]);
  }, 120_000);

  it("publishes, updates and reads back the live site through the existing publisher", async () => {
    const { send, evaluate, click, fill, until } = browser;
    expect(siteId).toBeGreaterThan(0);
    const name = "Harbor Browser Studio";
    const publishDirectly = (body: object) => evaluate(`fetch("/api/publish",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(${JSON.stringify(body)})}).then(r=>r.text())`);
    const publishFromDialog = async (label: string) => {
      await click('[data-testid="button-publish"]');
      await until(async () => {
        const failure = await evaluate('document.querySelector(\'[data-testid="text-publish-error"]\')?.textContent');
        if (failure) throw new Error(`Publishing failed: ${failure}`);
        return exists("text-publish-url");
      }, label);
      expect(await evaluate('document.querySelector(\'[data-testid="text-publish-url"] a\').href')).toBe(`${liveUrl}/`);
    };
    const first = await savedDocument();
    expect(first.publishedUrl).toBeUndefined();
    // Neither an old revision nor browser-altered HTML can go live.
    expect(await publishDirectly({ subdomain: liveSubdomain, title: name, htmlContent: first.html, conversationId: siteId, expectedRevision: "stale-revision" })).toContain("saved template source changed");
    expect(await publishDirectly({ subdomain: liveSubdomain, title: name, htmlContent: first.html.replace("</body>", "<p>Not the saved source</p></body>"), conversationId: siteId, expectedRevision: first.revision })).toContain("saved template source changed");
    expect(await liveSites()).toEqual([]);
    expect(state.dns).toEqual([]);

    await click('[data-testid="button-open-publish"]');
    await fill('[data-testid="input-subdomain"]', liveSubdomain);
    expect(await evaluate('document.querySelector(\'[data-testid="input-subdomain"]\').value')).toBe(liveSubdomain);
    await publishFromDialog("confirmed live address");
    let live = await liveSites();
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ user_id: owner, subdomain: liveSubdomain, title: name, app_status: "active", cloudflare_dns_record_id: "isolated-dns-fixture" });
    // Read-back: the stored live page is the saved source, as named and cleaned by the publisher.
    expect(live[0].html_content).toBe(liveBytes(first.html, name));
    expect(live[0].html_content).toContain("Reviewed AI suggestion applied");
    expect(live[0].html_content).toContain('data-hero-layout="split"');
    const published = await savedDocument();
    expect(published.publishedUrl).toBe(liveUrl);
    expect(published.revision).toBe(first.revision);
    expect(storedHtml()).toBe(first.html);
    expect((await database.query("SELECT status FROM projects WHERE id=$1", [projectId])).rows[0].status).toBe("published");
    const library = await evaluate('fetch("/api/app-library").then(r=>r.json())');
    expect(library.apps.find((entry: any) => entry.project?.id === projectId).publishedApps.map((site: any) => site.subdomain)).toEqual([liveSubdomain]);
    expect(state.dns).toEqual([liveSubdomain]);
    await until(async () => state.mail.length === 1, "publish notice captured by the mail fixture");
    expect(state.mail[0]).toEqual({ kind: "sendAppPublishedEmail", to: email });

    // Reopen later: the live state comes from the server, and an unsaved edit cannot be published.
    await send("Page.reload");
    await until(() => evaluate(`document.querySelector('[data-testid="link-published-url"]')?.href===${JSON.stringify(`${liveUrl}/`)}`), "live address after reload");
    expect(await saveStatus()).toBe("published");
    await fill('[data-testid="input-headline"]', "Second live revision");
    await until(async () => (await saveStatus()) === "unsaved", "unsaved edit after publishing");
    await click('[data-testid="button-open-publish"]');
    await until(() => exists("text-publish-needs-save"), "unsaved publishing blocked");
    expect(await exists("button-publish")).toBe(false);
    await click('[data-testid="button-save-before-publish"]');
    await until(() => exists("input-subdomain"), "saved before updating the live site");
    // Saved is not Live: the public page still shows the previous revision.
    expect(storedHtml()).toContain("Second live revision");
    expect((await liveSites())[0].html_content).not.toContain("Second live revision");
    // Updating must target the existing live address, not a second site.
    expect(await evaluate('document.querySelector(\'[data-testid="input-subdomain"]\').value')).toBe(liveSubdomain);
    await publishFromDialog("confirmed live update");
    live = await liveSites();
    expect(live).toHaveLength(1);
    const updated = await savedDocument();
    expect(live[0].html_content).toBe(liveBytes(updated.html, name));
    expect(live[0].html_content).toContain("Second live revision");
    const versions = (await database.query("SELECT version_number,snapshot_reason,html_content FROM published_app_versions ORDER BY id")).rows;
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version_number: 1, snapshot_reason: "publish", html_content: liveBytes(first.html, name) });
    expect(state.dns).toEqual([liveSubdomain]);
    await until(async () => state.mail.length === 2, "update notice captured by the mail fixture");
    expect((await database.query("SELECT id FROM projects")).rows).toHaveLength(1);
    expect(state.refused).toEqual([]);
    expect(externalAttempts).toEqual([]);
    expect(exceptions).toEqual([]);
  }, 120_000);

  it("keeps the signed-in Agent usable on phone, tablet, laptop and reduced keyboard space", async () => {
    const { send, evaluate, click, fill, until } = browser;
    const conversation = (await database.query("INSERT INTO conversations(user_id,title) VALUES($1,'Responsive workspace') RETURNING id", [owner])).rows[0].id;
    const html = "<!DOCTYPE html><html><body><h1>Customer studio</h1><p>Your saved website preview.</p></body></html>";
    const message = (await database.query("INSERT INTO messages(conversation_id,role,content) VALUES($1,'assistant',$2) RETURNING id",
      [conversation, `Your draft is ready for review.\n\n\`\`\`html\n${html}\n\`\`\``])).rows[0].id;
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.navigate", { url: `${origin}/chat?conversation=${conversation}` });
    await until(() => evaluate(`!!document.querySelector('[data-testid="message-assistant-db-${message}"]')`), "saved Agent conversation");
    await fill('[data-testid="input-prompt"]', "Keep this unsent draft while I check my website");
    const measure = () => evaluate(`(() => {
      const shell=document.querySelector('[data-testid="agent-shell"]'), thread=document.querySelector('[data-testid="agent-messages"]');
      const composer=document.querySelector('.agent-composer'), input=document.querySelector('[data-testid="input-prompt"]');
      const r=shell.getBoundingClientRect(), c=composer.getBoundingClientRect(), t=thread.getBoundingClientRect();
      return {overflow:document.documentElement.scrollWidth>innerWidth+2, shellBottom:r.bottom, height:innerHeight,
        composerBottom:c.bottom, threadHeight:t.height, headers:shell.querySelectorAll(':scope > header').length,
        globalHeaders:document.querySelectorAll('main > header').length, publishButtons:shell.querySelectorAll('[data-testid="button-publish"]').length,
        messagePublish:shell.querySelectorAll('[data-testid^="button-publish-message"]').length,
        searchButtons:shell.querySelectorAll('button[aria-label="Search code and web sources"]').length,
        sidebarGap:document.querySelector('[data-slot="sidebar-gap"]')?.getBoundingClientRect().width||0,
        previewVisible:!!document.querySelector('[data-testid="workspace-preview"]')?.getBoundingClientRect().width,
        inputSize:parseFloat(getComputedStyle(input).fontSize), draft:input.value};
    })()`);
    await mkdir("generated-artifacts/agent-ux", { recursive: true });
    for (const [width, height] of [[390, 844], [820, 1024], [1366, 900], [320, 640], [390, 420]]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      await until(async () => {
        const result = await measure();
        return result.height === height && Math.abs(result.shellBottom - height) <= 2 && result.composerBottom <= height + 2;
      }, `workspace fits ${width}x${height}`);
      const result = await measure();
      expect(result, `${width}x${height}`).toMatchObject({ overflow: false, headers: 1, globalHeaders: 0, publishButtons: 1, messagePublish: 0, searchButtons: 1,
        draft: "Keep this unsent draft while I check my website", previewVisible: width >= 768 });
      expect(result.threadHeight, `${width}x${height} thread`).toBeGreaterThan(150);
      if (width < 1024) expect(result.sidebarGap).toBe(0);
      if (width < 768) expect(result.inputSize).toBeGreaterThanOrEqual(16);
      if ([390, 820, 1366].includes(width) && height > 420) {
        const screenshot = await send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
        await writeFile(`generated-artifacts/agent-ux/workspace-${width}.jpg`, Buffer.from(screenshot.data, "base64"));
      }
    }
    // The short viewport emulates reduced keyboard space, not a physical iOS keyboard.
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await until(async () => {
      const result = await measure();
      return result.height === 844 && Math.abs(result.shellBottom - 844) <= 2;
    });
    const before = await measure();
    expect(serviceAccountChecks).toBe(0); // Optional services are not fetched just by opening chat.
    await click('[data-testid="button-services"]');
    await until(() => evaluate('!!document.querySelector(\'[data-testid="services-unavailable"]\')'), "bounded account read retries");
    expect(serviceAccountChecks).toBe(3);
    expect(await evaluate('document.querySelector(\'[data-testid="services-unavailable"]\').innerText')).not.toMatch(/HTTP 503|Inspect saved actions/);
    expect(await evaluate('!!document.querySelector(\'[data-testid="button-enter-services-mode"]\')')).toBe(false);
    await click('[data-testid="button-close-services"]');
    await until(() => evaluate('!document.querySelector(\'[role="dialog"]\')'));
    expect((await measure()).threadHeight).toBe(before.threadHeight);
    expect((await measure()).draft).toBe(before.draft);
    await click('[data-testid="button-mobile-files"]');
    await until(() => evaluate('document.querySelector(\'[role="dialog"]\')?.innerText.includes("Project files")'));
    await click('[role="dialog"] button:has(.sr-only)');
    await until(() => evaluate('!document.querySelector(\'[role="dialog"]\')'));
    await evaluate(`Array.from(document.querySelectorAll('[aria-label="Workspace view"] button')).find(b=>b.textContent==="Preview").click()`);
    await until(() => evaluate('!!document.querySelector(\'[data-testid="workspace-preview"]\')?.getBoundingClientRect().width'));
    expect(await evaluate('document.querySelector(\'iframe[title^="Saved website preview"]\')?.getAttribute("srcdoc")')).toBe(html);
    await evaluate(`Array.from(document.querySelectorAll('[aria-label="Workspace view"] button')).find(b=>b.textContent==="Chat").click()`);
    await click('[data-testid="button-publish"]');
    await until(() => evaluate('!!document.querySelector(\'[data-testid="input-publish-title"]\')'), "existing publish dialog");
    await click('[role="dialog"] button:has(.sr-only)');
    await until(() => evaluate('!document.querySelector(\'[role="dialog"]\')'));
    expect((await measure()).draft).toBe(before.draft);
    expect(state.refused).toEqual([]);
    expect(externalAttempts).toEqual([]);
    expect(exceptions).toEqual([]);
  }, 120_000);

  it("revokes the signed-in session on logout", async () => {
    const { evaluate } = browser;
    expect(await evaluate('fetch("/api/template-sites").then(r=>r.status)')).toBe(200);
    await evaluate('fetch("/cf-auth/logout",{method:"POST"}).then(r=>{if(!r.ok)throw Error("Logout failed")})');
    expect(await evaluate('fetch("/api/template-sites").then(r=>r.status)')).toBe(401);
    expect(externalAttempts).toEqual([]);
    expect(exceptions).toEqual([]);
  }, 120_000);
});
