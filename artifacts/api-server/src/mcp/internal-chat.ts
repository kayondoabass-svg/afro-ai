import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, RequestHandler } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ConnectProductChatBody, GetProductChatConnectionResponse, GetProductChatActionsResponse } from "@workspace/api-zod";
import { redactPrivateCredentials } from "../chat-credential-safety";
import { buildMcpServer, mcpPublicOrigin } from "./server";
import { McpOAuth } from "./oauth";
import { canonicalJson, digest, opaque, McpError, PRODUCTS, SCOPES, FOUNDER_SCOPES, type McpGrant } from "./policy";
import { requireMcpFounder } from "./founder-tools";
import { ownerRateLimit, publicOperation, readOperation } from "./operations";
import { productEntitlements } from "./product-services";

const uuid = z.string().uuid();
export type ProductTurn = { id: string; owner_id: string; conversation_id: number; grant_id: string;
  request_hash: string; status: string; reply: string | null; attempted: boolean };
type ConversationLookup = (id: number) => Promise<{ userId?: string | null } | undefined>;

function cipherKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new McpError(503, "Secure service consent is not configured.");
  return Buffer.from(hkdfSync("sha256", secret, "afro-ai", "internal-chat-pkce-v1", 32));
}
export function sealVerifier(value: string, aad: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  cipher.setAAD(Buffer.from(aad));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(b => b.toString("base64url")).join(".");
}
export function openVerifier(value: string, aad: string) {
  const parts = value.split(".");
  if (parts.length !== 3) throw new McpError(403, "Start service consent again.");
  const [iv, tag, encrypted] = parts.map(p => Buffer.from(p, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", cipherKey(), iv);
  cipher.setAAD(Buffer.from(aad)); cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(encrypted), cipher.final()]).toString("utf8");
}
const flowAad = (owner: string, client: string, origin: string) => JSON.stringify({ owner, client, origin });

/** A real owner-consented OAuth grant, not an all-powerful system identity. */
export async function productChatGrant(db: Pool, owner: string, origin: string): Promise<McpGrant> {
  const grant = (await db.query(`SELECT g.* FROM chat_mcp_bindings b
    JOIN mcp_grants g ON g.id=b.grant_id AND g.owner_id=b.owner_id JOIN users u ON u.id=b.owner_id
    WHERE b.owner_id=$1 AND b.origin=$2 AND u.email_verified IS NOT NULL
    AND g.revoked_at IS NULL AND g.expires_at>now()
    AND EXISTS(SELECT 1 FROM mcp_authorizations a WHERE a.grant_id=g.id
      AND a.client_id=g.client_id AND a.resource=$3 AND a.consumed_at IS NOT NULL)`,
  [owner, origin, `${origin}/api/mcp`])).rows[0];
  if (!grant) throw new McpError(403, "Connect your selected services before using service actions.", "PRODUCT_CHAT_CONNECT");
  return grant;
}

export async function productChatSnapshot(db: Pool, owner: string, origin: string) {
  const grant = await productChatGrant(db, owner, origin);
  const entries = await Promise.all(PRODUCTS.filter(p => grant.scopes.includes(`${p}:read`)).map(async product => {
    const entitlement = await productEntitlements(owner, product);
    // Only relevant billing/setup fields, never user records, credentials or the full account row.
    const selected = Object.fromEntries(["plan", "status", "expired", "expiresAt", "source",
      "creditWalletCents", "aiReplyCostCents"].filter(k => k in entitlement).map(k => [k, (entitlement as Record<string, unknown>)[k]]));
    return [product, selected] as const;
  }));
  return { grant, snapshot: Object.fromEntries(entries) };
}

/** Use the actual MCP server through its SDK transport, including per-call grant checks. */
export async function withProductMcp<T>(db: Pool, owner: string, origin: string,
  run: (client: Client, grant: McpGrant) => Promise<T>): Promise<T> {
  const grant = await productChatGrant(db, owner, origin), oauth = new McpOAuth(db, origin);
  const connection = await db.connect();
  let tokens: Awaited<ReturnType<McpOAuth["issue"]>>;
  try {
    await connection.query("BEGIN");
    tokens = await oauth.issue(connection, grant);
    await connection.query("UPDATE mcp_tokens SET expires_at=least(expires_at,now()+interval '2 minutes') WHERE hash=$1", [digest(tokens.access_token)]);
    await connection.query("DELETE FROM mcp_tokens WHERE hash=$1", [digest(tokens.refresh_token)]);
    await connection.query("COMMIT");
  } catch (error) { await connection.query("ROLLBACK"); throw error; }
  finally { connection.release(); }
  const server = buildMcpServer(db, oauth, grant, tokens.access_token);
  const client = new Client({ name: "Afro AI Chat", version: "1.0.0" });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return await run(client, grant);
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
    await db.query("DELETE FROM mcp_tokens WHERE hash=ANY($1::text[])",
      [[digest(tokens.access_token), digest(tokens.refresh_token)]]);
  }
}

export function productOperationKey(turnId: string, name: string, args: unknown) {
  // Idempotent across regenerated model tool-call IDs and repeated identical calls.
  return `${uuid.parse(turnId).replaceAll("-", "")}_${digest(canonicalJson({ name, args })).slice(0, 40)}`;
}
export async function beginProductTurn(db: Pool, owner: string, conversation: number, origin: string,
  id: string, content: string, language: string) {
  uuid.parse(id);
  const hash = digest(JSON.stringify({ content, language, conversation }));
  const old = (await db.query("SELECT * FROM chat_mcp_turns WHERE id=$1", [id])).rows[0] as ProductTurn | undefined;
  if (old) {
    if (old.owner_id !== owner || old.conversation_id !== conversation) throw new McpError(404, "Request not found.");
    if (old.request_hash !== hash) throw new McpError(409, "This request identifier belongs to different content.");
    return { turn: old, fresh: false };
  }
  const grant = await productChatGrant(db, owner, origin);
  const inserted = (await db.query(`INSERT INTO chat_mcp_turns(id,owner_id,conversation_id,grant_id,request_hash)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING RETURNING *`, [id, owner, conversation, grant.id, hash])).rows[0] as ProductTurn | undefined;
  if (!inserted) return beginProductTurn(db, owner, conversation, origin, id, content, language);
  return { turn: inserted, fresh: true };
}

export async function completeProductTurn(db: Pool, turn: ProductTurn, reply: string) {
  // Messages and the replay record commit together. A lost HTTP response is safe to recover.
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const row = (await client.query("SELECT status FROM chat_mcp_turns WHERE id=$1 AND owner_id=$2 FOR UPDATE", [turn.id, turn.owner_id])).rows[0];
    if (row?.status !== "running") throw new McpError(409, "This request is no longer running. Check its saved actions.");
    await client.query("INSERT INTO messages(conversation_id,role,content) VALUES($1,'assistant',$2)", [turn.conversation_id, reply]);
    await client.query("UPDATE chat_mcp_turns SET status='completed',reply=$2,finished_at=now() WHERE id=$1", [turn.id, reply]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

export function registerProductChat(app: Express, auth: RequestHandler, db: Pool, getConversation: ConversationLookup,
  originFor: typeof mcpPublicOrigin = mcpPublicOrigin) {
  const wrap = (fn: (req: any, res: any) => Promise<unknown>): RequestHandler => async (req: any, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try { await ownerRateLimit(db, req.user.claims.sub); await fn(req, res); }
    catch (error) {
      const status = error instanceof McpError ? error.status : error instanceof z.ZodError ? 400 : 503;
      res.status(status).json({ error: error instanceof McpError ? redactPrivateCredentials(error.message) :
        "Service actions are unavailable. Inspect saved actions before submitting another request." });
    }
  };
  const browserGuard: RequestHandler = (req, res, next) => {
    try {
      if (req.get("Origin") !== originFor(req) || req.get("Sec-Fetch-Site") === "cross-site" ||
        (req.method !== "DELETE" && !req.is("application/json"))) throw new Error();
      next();
    } catch { res.status(403).json({ error: "Use your signed-in Afro AI account to change service access." }); }
  };
  const ownedConversation = async (owner: string, id: number) => {
    if (!Number.isSafeInteger(id) || id <= 0 || (await getConversation(id))?.userId !== owner)
      throw new McpError(404, "Conversation not found.");
  };
  app.get("/api/chat/products/connection", auth, wrap(async (req, res) => {
    try {
      const { grant, snapshot } = await productChatSnapshot(db, req.user.claims.sub, originFor(req));
      res.json(GetProductChatConnectionResponse.parse({ connected: true, scopes: grant.scopes,
        expiresAt: new Date(grant.expires_at).toISOString(), snapshotJson: JSON.stringify(snapshot) }));
    } catch (error) {
      if (!(error instanceof McpError) || error.code !== "PRODUCT_CHAT_CONNECT") throw error;
      res.json({ connected: false, scopes: [], snapshotJson: "{}" });
    }
  }));
  app.post("/api/chat/products/connection", auth, browserGuard, wrap(async (req, res) => {
    const { conversationId, founder } = ConnectProductChatBody.strict().parse(req.body);
    const owner = req.user.claims.sub, origin = originFor(req), oauth = new McpOAuth(db, origin);
    if(founder) await requireMcpFounder(owner,db);
    if (conversationId) await ownedConversation(owner, conversationId);
    const verifier = opaque(), state = opaque();
    cipherKey(); // Fail closed before client registration if pending-flow encryption is unavailable.
    const client = await oauth.clientsStore.registerClient({ client_name: "Afro AI Chat",
      redirect_uris: [`${origin}/api/chat/products/callback`], token_endpoint_auth_method: "none" });
    const returnTo = founder ? "/admin-command" : conversationId ? `/chat?conversationId=${conversationId}` : "/chat";
    await db.query("DELETE FROM chat_mcp_flows WHERE owner_id=$1", [owner]);
    await db.query(`INSERT INTO chat_mcp_flows(state_hash,owner_id,client_id,origin,verifier,return_to,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes')`, [digest(state), owner, client.client_id, origin,
      sealVerifier(verifier, flowAad(owner, client.client_id, origin)), returnTo]);
    const params = new URLSearchParams({ response_type: "code", client_id: client.client_id, state,
      redirect_uri: `${origin}/api/chat/products/callback`, code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      scope: (founder ? [...FOUNDER_SCOPES] : SCOPES.filter(s=>!s.startsWith("founder:"))).join(" "), resource: oauth.resource });
    res.json({ redirectUrl: `${origin}/authorize?${params}` });
  }));
  app.get("/api/chat/products/callback", auth, wrap(async (req, res) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    const owner = req.user.claims.sub, origin = originFor(req);
    const state = z.string().regex(/^[A-Za-z0-9_-]{43}$/).parse(req.query.state);
    const flow = (await db.query(`UPDATE chat_mcp_flows SET consumed_at=now() WHERE state_hash=$1 AND owner_id=$2 AND origin=$3
      AND expires_at>now() AND consumed_at IS NULL RETURNING *`, [digest(state), owner, origin])).rows[0];
    if (!flow) throw new McpError(403, "This service connection expired or was already used. Start again.");
    const target = new URL(flow.return_to, origin);
    if (req.query.error) {
      await db.query("DELETE FROM chat_mcp_flows WHERE state_hash=$1 AND owner_id=$2", [digest(state), owner]);
      const returnPage = new URL("/mcp/return", origin);
      returnPage.searchParams.set("result", "cancelled");
      returnPage.searchParams.set("returnTo", target.pathname + target.search);
      res.redirect(303, returnPage.pathname + returnPage.search); return;
    }
    const code = z.string().min(1).max(512).parse(req.query.code);
    const oauth = new McpOAuth(db, origin), client = await oauth.clientsStore.getClient(flow.client_id);
    if (!client) throw new McpError(403, "Connection request unavailable.");
    const verifier = openVerifier(flow.verifier, flowAad(owner, client.client_id, origin));
    const expected = Buffer.from(await oauth.challengeForAuthorizationCode(client, code));
    const actual = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new McpError(403, "Connection verification failed.");
    // We use the provider in-process: its router normally performs this PKCE check.
    const tokens = await oauth.exchangeAuthorizationCode(client, code, verifier, `${origin}/api/chat/products/callback`, new URL(oauth.resource));
    try {
      const grant = await oauth.grant(tokens.access_token);
      if (grant.owner_id !== owner || grant.client_id !== client.client_id) throw new McpError(403, "Account changed during service consent. Start again.");
      const connection = await db.connect();
      try {
        await connection.query("BEGIN");
        // Serialize replacement/revocation for this owner, not all customer accounts.
        await connection.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
        const active = (await connection.query(`SELECT state_hash FROM chat_mcp_flows WHERE state_hash=$1
          AND owner_id=$2 AND client_id=$3 AND expires_at>now() AND consumed_at IS NOT NULL FOR UPDATE`,
        [digest(state), owner, client.client_id])).rows[0];
        if (!active) throw new McpError(403, "This service connection was cancelled. Start again.");
        await connection.query(`UPDATE mcp_grants SET revoked_at=now() WHERE id IN
          (SELECT grant_id FROM chat_mcp_bindings WHERE owner_id=$1) AND id<>$2`, [owner, grant.id]);
        await connection.query(`INSERT INTO chat_mcp_bindings(owner_id,grant_id,origin) VALUES($1,$2,$3)
          ON CONFLICT(owner_id) DO UPDATE SET grant_id=excluded.grant_id,origin=excluded.origin,created_at=now()`, [owner, grant.id, origin]);
        await connection.query("DELETE FROM chat_mcp_flows WHERE state_hash=$1 AND owner_id=$2", [digest(state), owner]);
        await connection.query("COMMIT");
      } catch (error) { await connection.query("ROLLBACK"); throw error; }
      finally { connection.release(); }
    } finally {
      // Persist only the consent binding, never bearer/refresh tokens or customer API keys.
      await db.query("DELETE FROM mcp_tokens WHERE hash=ANY($1::text[])", [[digest(tokens.access_token), digest(tokens.refresh_token)]]);
    }
    const returnPage = new URL("/mcp/return", origin);
    returnPage.searchParams.set("result", "connected");
    returnPage.searchParams.set("returnTo", target.pathname + target.search);
    res.redirect(303, returnPage.pathname + returnPage.search);
  }));
  app.delete("/api/chat/products/connection", auth, browserGuard, wrap(async (req, res) => {
    const owner = req.user.claims.sub;
    const connection = await db.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await connection.query(`UPDATE mcp_grants SET revoked_at=coalesce(revoked_at,now())
        WHERE owner_id=$1 AND id IN (SELECT grant_id FROM chat_mcp_bindings WHERE owner_id=$1)`, [owner]);
      await connection.query("DELETE FROM chat_mcp_bindings WHERE owner_id=$1", [owner]);
      await connection.query("DELETE FROM chat_mcp_flows WHERE owner_id=$1", [owner]);
      await connection.query("COMMIT");
    } catch (error) { await connection.query("ROLLBACK"); throw error; }
    finally { connection.release(); }
    res.sendStatus(204);
  }));
  app.get("/api/conversations/:id/product-actions", auth, wrap(async (req, res) => {
    const owner = req.user.claims.sub, conversation = Number(req.params.id);
    await ownedConversation(owner, conversation);
    await db.query(`UPDATE chat_mcp_turns SET status=CASE WHEN attempted THEN 'unknown' ELSE 'failed' END,finished_at=now()
      WHERE owner_id=$1 AND conversation_id=$2 AND status='running' AND created_at<now()-interval '3 minutes'`, [owner, conversation]);
    const turns = (await db.query(`SELECT id,status,reply FROM chat_mcp_turns WHERE owner_id=$1 AND conversation_id=$2
      ORDER BY created_at DESC LIMIT 20`, [owner, conversation])).rows;
    const ids = (await db.query(`SELECT o.id,o.grant_id FROM mcp_operations o JOIN chat_mcp_turns t
      ON t.grant_id=o.grant_id AND left(o.idempotency_key,32)=replace(t.id::text,'-','')
      WHERE t.owner_id=$1 AND t.conversation_id=$2 AND o.owner_id=$1 ORDER BY o.created_at DESC LIMIT 20`, [owner, conversation])).rows;
    const operations = [];
    for (const row of ids) operations.push(publicOperation(await readOperation(db, row.id, owner, row.grant_id)));
    res.json(GetProductChatActionsResponse.parse({ turns: turns.map(t => ({ id: t.id, status: t.status, ...(t.reply ? { reply: t.reply } : {}) })), operations }));
  }));
}
