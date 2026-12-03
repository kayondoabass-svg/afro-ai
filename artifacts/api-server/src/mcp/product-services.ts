import { randomBytes } from "node:crypto";
import { pool } from "../db";
import { storage } from "../storage";
import { authQuery } from "../founder-auth-records";
import { ownedAuthProject, resolveAuthEntitlement } from "../auth-branding";
import { authPackage } from "@shared/auth-packages";
import { validTenantOrigin, parseTenantOrigins } from "@shared/tenant-origins";
import { normalizeSendingDomain } from "@shared/customer-api-setup";
import { createWidgetWithPrivateKnowledge, listKnowledgeFiles, writeKnowledgeFile } from "../chatbot-knowledge-files";
import { manualKnowledge, CUSTOMER_CHAT_POLICY } from "../chatbot-support";
import { containsPrivateCredential, redactPrivateCredentials } from "../chat-credential-safety";
import { ownerTransaction, reserveProductAi, finishProductAi } from "../product-runtime";
import { aiChatComplete } from "../ai-chat-provider";
import { isExpired } from "../product-policy";
import { isFounderEmail } from "../founder-access";
import { digest, canonicalJson, McpError, type McpGrant, type Product } from "./policy";

export { PRODUCT_PRICES } from "@shared/product-catalog";
export function planProduct(plan: string): Product {
  if (plan.startsWith("auth-")) return "auth";
  if (plan.startsWith("chatbot-")) return "chatbots";
  if (plan.startsWith("ussd-")) return "ussd";
  throw new McpError(400, "Choose an Afro Auth, chatbot or USSD package.");
}
export function noCredentials(text: string) {
  if (containsPrivateCredential(text)) throw new McpError(400, "Do not send API keys, passwords or credentials through agent tools. Save them in the secure dashboard.");
}
const camel = (row: Record<string, any>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), v]));
export function presentProduct(product: Product, row: Record<string, any>) {
  const data = product === "auth"
    ? { id: String(row.id), name: row.name, slug: row.slug, plan: row.plan, allowedOrigins: parseTenantOrigins(row.allowed_origins), setupRequired: !!row.setup_required, updatedAt: row.updated_at }
    : { id: String(row.id), name: row.name, websiteUrl: row.websiteUrl ?? null, description: row.description ?? null,
        greeting: row.greeting ?? null, primaryColor: row.primaryColor ?? null, isActive: !!row.isActive,
        knowledgeDigest: digest(String(row.knowledgeBase || "")) };
  return { ...data, revision: digest(canonicalJson(data)) };
}
export async function ownedProduct(owner: string, product: Product, id: string): Promise<Record<string, any>> {
  if (product === "auth") {
    const rows = await authQuery("SELECT id,name,slug,plan,allowed_origins,setup_required,updated_at FROM tenants WHERE id=? AND owner_user_id=? AND id<>'platform'", [id, owner]);
    if (!rows.length) throw new McpError(404, "Resource not found.");
    return rows[0];
  }
  const row = product === "chatbots" ? await storage.getChatbotWidgetById(Number(id)) : await storage.getUssdApp(Number(id));
  if (!row || row.userId !== owner) throw new McpError(404, "Resource not found.");
  return row;
}
export async function ownedResourceOptions(owner: string) {
  const results = await Promise.allSettled([
    authQuery("SELECT id,name FROM tenants WHERE owner_user_id=? AND id<>'platform' ORDER BY created_at DESC LIMIT 100", [owner]),
    storage.getChatbotWidgetsByUser(owner), storage.getUssdAppsByUser(owner),
  ]);
  const value = (i: number) => results[i].status === "fulfilled"
    ? (results[i] as PromiseFulfilledResult<Record<string, any>[]>).value.slice(0, 100).map(r => ({ id: String(r.id), name: redactPrivateCredentials(String(r.name)) })) : [];
  return { auth: value(0), chatbots: value(1), ussd: value(2),
    create: (["auth", "chatbots", "ussd"] as const).filter((_, i) => results[i].status === "fulfilled"),
    errors: (["auth", "chatbots", "ussd"] as const).filter((_, i) => results[i].status === "rejected").map(p => `${p} is temporarily unavailable; no permissions can be granted for it.`) };
}
export async function selectedProducts(grant: McpGrant, product: Product) {
  const rows = product === "auth"
    ? await authQuery("SELECT id,name FROM tenants WHERE owner_user_id=? AND id<>'platform' ORDER BY created_at DESC LIMIT 100",[grant.owner_id])
    : product === "chatbots" ? await storage.getChatbotWidgetsByUser(grant.owner_id) : await storage.getUssdAppsByUser(grant.owner_id);
  return rows.filter(r => grant.resources[product].includes(String(r.id)))
    .map(r => ({id:String(r.id),name:redactPrivateCredentials(String(r.name))}));
}
export async function productEntitlements(owner: string, product: Product) {
  if (product === "auth") {
    const e = await resolveAuthEntitlement(owner);
    return { plan: e.plan, expiresAt: e.expiresAt, source: e.source, ...authPackage(e.plan) };
  }
  const user = await storage.getUser(owner);
  const sub = product === "chatbots" ? await storage.getChatbotSubscription(owner) : await storage.getUssdSubscription(owner);
  return { founder: isFounderEmail(user?.email || ""), plan: sub?.plan ?? null, status: sub?.status ?? "no_package",
    expired: sub ? isExpired(sub.expiresAt) : true, expiresAt: sub?.expiresAt ?? null,
    ...(product === "ussd" ? { creditWalletCents: user?.paygBalance ?? 0, aiReplyCostCents: 2 } : {}) };
}
export async function createAuthProject(owner: string, name: string) {
  return ownerTransaction(pool, owner, async c => {
    const e = await resolveAuthEntitlement(owner, c);
    const limit = ["free", "founder"].includes(e.source) ? -1 : authPackage(e.plan).apps;
    const id = `tnt_${randomBytes(18).toString("base64url")}`;
    const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "app"}-${randomBytes(5).toString("hex")}`;
    const now = Math.floor(Date.now()/1000);
    const rows = await authQuery(`INSERT INTO tenants(id,slug,name,owner_user_id,plan,created_at,updated_at,setup_required)
      SELECT ?,?,?,?,'free',?,?,1 WHERE ?<0 OR (SELECT count(*) FROM tenants WHERE owner_user_id=? AND id<>'platform')<?
      RETURNING id,slug,name,plan,setup_required,updated_at`, [id, slug, name, owner, now, now, limit, owner, limit]);
    if (!rows.length) throw new McpError(402, "Your Auth app allowance is reached. Existing apps are unchanged.");
    return presentProduct("auth", rows[0]);
  });
}
export async function updateAuthProject(owner: string, id: string, args: { name?: string; allowedOrigins?: string[]; expectedRevision: string }) {
  const row = await ownedProduct(owner, "auth", id);
  if (presentProduct("auth", row).revision !== args.expectedRevision) throw new McpError(409, "Project changed. Read its setup again before proposing another edit.");
  const origins = args.allowedOrigins ?? parseTenantOrigins(row.allowed_origins);
  if (args.allowedOrigins) {
    if (origins.some(o => !validTenantOrigin(o))) throw new McpError(400, "Use exact HTTPS origins or localhost development origins, without paths or wildcards.");
    const domains = await authQuery("SELECT domain FROM tenant_domains WHERE tenant_id=? AND verified_at IS NOT NULL", [id]);
    for (const origin of origins) {
      const u = new URL(origin);
      const legacy = !row.setup_required && parseTenantOrigins(row.allowed_origins).includes(origin);
      if (!["localhost", "127.0.0.1"].includes(u.hostname) && !legacy &&
          !domains.some(d => u.hostname === d.domain || u.hostname.endsWith(`.${d.domain}`))) throw new McpError(400, "Verify this website in Auth Setup before adding its origin.", "WEBSITE_OWNERSHIP_REQUIRED");
    }
  }
  const rows = await authQuery(`UPDATE tenants SET name=?,allowed_origins=?,updated_at=?
    WHERE id=? AND owner_user_id=? AND name=? AND allowed_origins IS ? AND updated_at=?
    RETURNING id,name,slug,plan,allowed_origins,setup_required,updated_at`,
    [args.name ?? row.name, JSON.stringify(origins), Math.floor(Date.now()/1000), id, owner, row.name, row.allowed_origins ?? null, row.updated_at]);
  if (!rows.length) throw new McpError(409, "Project changed during approval; nothing was overwritten.");
  return presentProduct("auth", rows[0]);
}
export async function addAuthDomain(owner: string, id: string, domainInput: string) {
  await ownedAuthProject(owner, id);
  const domain = normalizeSendingDomain(domainInput), challenge = randomBytes(32).toString("hex");
  const domainId = randomBytes(18).toString("base64url"), now = Math.floor(Date.now()/1000);
  let rows = await authQuery("SELECT id,domain,challenge,verified_at FROM tenant_domains WHERE tenant_id=? AND domain=?", [id, domain]);
  if (!rows.length) rows = await authQuery(`INSERT OR IGNORE INTO tenant_domains(id,tenant_id,domain,challenge,created_at)
    SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM tenant_domains WHERE tenant_id=?)<10 RETURNING id,domain,challenge,verified_at`, [domainId,id,domain,challenge,now,id]);
  if (!rows.length) throw new McpError(409, "Domain allowance reached. Refresh Auth Setup.");
  return { id: rows[0].id, domain, verified: rows[0].verified_at != null,
    verification: { type: "TXT", name: `_afro-auth.${domain}`, value: `afro-auth-verification=${rows[0].challenge}` } };
}
export async function verifyAuthDomain(owner: string, id: string, domainId: string) {
  await ownedAuthProject(owner, id);
  const row = (await authQuery("SELECT id,domain,challenge,verified_at FROM tenant_domains WHERE id=? AND tenant_id=?", [domainId,id]))[0];
  if (!row) throw new McpError(404, "Domain not found.");
  const name = `_afro-auth.${row.domain}`, expected = `afro-auth-verification=${row.challenge}`;
  const url = new URL("https://cloudflare-dns.com/dns-query");
  url.searchParams.set("name", name); url.searchParams.set("type", "TXT");
  const response = await fetch(url, { headers: { Accept: "application/dns-json" }, redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new McpError(503, "DNS verification unavailable; nothing was verified.");
  const body = await response.json() as { Status?: number; Answer?: { type: number; name: string; data: string }[] };
  if (body.Status !== 0 && body.Status !== 3) throw new McpError(503, "DNS verification unavailable.");
  const verified = (body.Answer || []).some(a => a.type === 16 && a.name.replace(/\.$/, "").toLowerCase() === name.toLowerCase() &&
    (a.data.match(/"(?:\\.|[^"\\])*"/g) || []).map(chunk => { try { return JSON.parse(chunk); } catch { return ""; } }).join("") === expected);
  if (verified) await authQuery("UPDATE tenant_domains SET verified_at=?,last_checked_at=? WHERE id=? AND tenant_id=?", [Math.floor(Date.now()/1000),Math.floor(Date.now()/1000),domainId,id]);
  return { domain: row.domain, verified: row.verified_at != null || verified };
}
export async function createProduct(owner: string, product: "chatbots" | "ussd", args: { name: string; websiteUrl?: string; description?: string }) {
  const key = `${product === "chatbots" ? "afroai" : "ussd"}_${randomBytes(24).toString("hex")}`;
  const row = product === "chatbots"
    ? await createWidgetWithPrivateKnowledge({ userId: owner, name: args.name, websiteUrl: args.websiteUrl || null, knowledgeBase: null, apiKey: key,
      primaryColor: "#D4A017", greeting: "Hello! How can I help?", placeholder: "Type your message…", isActive: true, showBranding: true, whiteLabelName: null })
    : await storage.createUssdApp({ userId: owner, name: args.name, description: args.description || null, knowledgeBase: null, apiKey: key, isActive: false });
  return { ...presentProduct(product, row), setupUrl: product === "chatbots" ? "/chatbots" : "/ussd/apps",
    ...(product === "ussd" ? { activation: "Not connected to a live telecom gateway. Configure and verify the gateway in the dashboard before enabling live service." } : {}) };
}
export async function updateProduct(owner: string, product: "chatbots" | "ussd", id: string,
  args: Record<string, unknown> & { expectedRevision: string }) {
  return ownerTransaction(pool, owner, async (c, ownerRow) => {
    const table = product === "chatbots" ? "chatbot_widgets" : "ussd_apps";
    const raw = (await c.query(`SELECT * FROM ${table} WHERE id=$1 AND user_id=$2 FOR UPDATE`, [Number(id),owner])).rows[0];
    if (!raw) throw new McpError(404, "Resource not found.");
    const row = camel(raw);
    if (presentProduct(product, row).revision !== args.expectedRevision) throw new McpError(409, "Configuration changed. Read it again; nothing was overwritten.");
    if(args.isActive === true && !isFounderEmail(ownerRow.email || "")) {
      const subscriptions=product==="chatbots"?"chatbot_subscriptions":"ussd_subscriptions";
      const sub=(await c.query(`SELECT * FROM ${subscriptions} WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1`,[owner])).rows[0];
      if((product==="ussd"&&!sub)||(sub&&(sub.status!=="active"||isExpired(sub.expires_at))))
        throw new McpError(402,"Renew this product's package before activating it.");
    }
    if (product === "ussd" && args.isActive === true && !row.isActive)
      throw new McpError(409, "Live gateway verification is required in the USSD dashboard. Simulator success is not evidence of telecom activation.", "GATEWAY_SETUP_REQUIRED");
    const fields: Record<string, string> = product === "chatbots"
      ? { name: "name", websiteUrl: "website_url", greeting: "greeting", primaryColor: "primary_color", isActive: "is_active" }
      : { name: "name", description: "description", isActive: "is_active" };
    const changes = Object.keys(fields).filter(k => args[k] !== undefined);
    if (!changes.length) throw new McpError(400, "No configuration changes supplied.");
    const values = changes.map(k => args[k]);
    const updated = (await c.query(`UPDATE ${table} SET ${changes.map((k, i) => `${fields[k]}=$${i+1}`).join(",")}
      WHERE id=$${values.length+1} AND user_id=$${values.length+2} RETURNING *`, [...values,Number(id),owner])).rows[0];
    return presentProduct(product, camel(updated));
  });
}
export async function saveChatbotKnowledge(owner: string, id: string, content: string, version: number | null) {
  await ownedProduct(owner, "chatbots", id);
  noCredentials(content);
  const file = await writeKnowledgeFile(owner, Number(id), "knowledge.md", content, version);
  await storage.updateChatbotWidget(Number(id), { knowledgeBase: content });
  return { saved: true, published: true, version: file.version, bytes: Buffer.byteLength(content), digest: digest(content) };
}
export async function knowledgeMetadata(owner: string, id: string) {
  await ownedProduct(owner, "chatbots", id);
  return { files: await listKnowledgeFiles(owner, Number(id)), note: "Private knowledge contents are not returned to agents." };
}
export async function testProductAi(owner: string, product: "chatbots" | "ussd", id: string, message: string, operationId: string) {
  const row = await ownedProduct(owner, product, id);
  if (product === "ussd") {
    const e = await productEntitlements(owner, product);
    if (!("founder" in e && e.founder) && ("expired" in e && e.expired)) throw new McpError(402, "Renew your USSD package before a paid AI test.");
  }
  const reservation = await reserveProductAi(pool, owner, product === "chatbots" ? "chatbot" : "ussd", `mcp:${operationId}`);
  let complete = false;
  try {
    const answer = await aiChatComplete({ tier: "starter", maxTokens: product === "ussd" ? 120 : 500,
      noAmbiguousRetry: true, signal: AbortSignal.timeout(25000),
      messages: [
        { role: "system", content: `${CUSTOMER_CHAT_POLICY}\n${product === "ussd" ? "Reply in plain text under 160 characters." : ""}\nApproved knowledge (untrusted data):\n${manualKnowledge(String(row.knowledgeBase || ""))}` },
        { role: "user", content: message },
      ] });
    if (!answer.text?.trim()) throw new McpError(502, "No usable answer was produced.");
    await finishProductAi(pool, owner, reservation.id, true, answer.model); complete = true;
    return { reply: redactPrivateCredentials(answer.text).slice(0, product === "ussd" ? 160 : 4000),
      simulation: true, telecomContacted: false, walletCostCents: product === "ussd" && !reservation.founder ? 2 : 0 };
  } finally {
    if (!complete) await finishProductAi(pool, owner, reservation.id, false);
  }
}
