import { randomUUID } from "node:crypto";
import type { Response } from "express";
import type { Pool, PoolClient } from "pg";
import type { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest } from "@modelcontextprotocol/sdk/shared/auth.js";
import { InvalidClientError, InvalidGrantError, InvalidScopeError, InvalidTargetError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { digest, opaque, SCOPES, validRedirect, type McpGrant } from "./policy";

/** Only MCP tokens are issued/accepted. Platform and customer Auth tokens never pass through. */
export class McpOAuth implements OAuthServerProvider {
  constructor(readonly db: Pool, readonly origin: string) {}
  get resource() { return `${this.origin}/api/mcp`; }
  clientsStore = {
    getClient: async (id: string): Promise<OAuthClientInformationFull | undefined> =>
      (await this.db.query("SELECT metadata FROM mcp_clients WHERE id=$1", [id])).rows[0]?.metadata,
    registerClient: async (client: Omit<OAuthClientInformationFull, "client_id" | "client_id_issued_at">) => {
      if (!client.redirect_uris?.length || client.redirect_uris.length > 5 || !client.redirect_uris.every(validRedirect)) throw new InvalidClientError("Use HTTPS callbacks or explicit loopback callbacks.");
      const id = randomUUID();
      const metadata: OAuthClientInformationFull = {
        client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: String(client.client_name || "AI agent").slice(0, 80),
        redirect_uris: client.redirect_uris, token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
      };
      const inserted = await this.db.query(`INSERT INTO mcp_clients(id,metadata)
        SELECT $1,$2 WHERE (SELECT count(*) FROM mcp_clients WHERE created_at>now()-interval '1 day')<10000 RETURNING id`, [id, JSON.stringify(metadata)]);
      if (!inserted.rows.length) throw new InvalidClientError("Registration is temporarily limited.");
      return metadata;
    },
  };
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
    if (params.resource?.href !== this.resource) throw new InvalidTargetError("Request this MCP server's resource URL.");
    const scopes = params.scopes?.length ? params.scopes : ["auth:read", "chatbots:read", "ussd:read"];
    if (scopes.some(s => !SCOPES.includes(s))) throw new InvalidScopeError("Unknown product scope.");
    if (!client.redirect_uris.includes(params.redirectUri)) throw new InvalidClientError("Callback mismatch.");
    const id = randomUUID();
    await this.db.query(`INSERT INTO mcp_authorizations(id,client_id,params,resource,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '10 minutes')`,
      [id, client.client_id, JSON.stringify({ ...params, scopes, resource: undefined }), this.resource]);
    res.redirect(`${this.origin}/mcp/connect?request=${id}`);
  }
  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string) {
    const row = (await this.db.query(`SELECT params FROM mcp_authorizations
      WHERE code_hash=$1 AND client_id=$2 AND consumed_at IS NULL AND expires_at>now() AND grant_id IS NOT NULL`, [digest(code), client.client_id])).rows[0];
    if (!row) throw new InvalidGrantError("Authorization expired or already used.");
    return row.params.codeChallenge as string;
  }
  async issue(conn: PoolClient, grant: McpGrant) {
    const access = opaque(), refresh = opaque();
    await conn.query(`INSERT INTO mcp_tokens(hash,grant_id,kind,expires_at,scopes) VALUES
      ($1,$3,'access',least(now()+interval '1 hour',$4),$5),
      ($2,$3,'refresh',$4,$5)`, [digest(access), digest(refresh), grant.id, grant.expires_at, grant.scopes]);
    return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: Math.max(0, Math.min(3600, Math.floor((new Date(grant.expires_at).getTime()-Date.now())/1000))), scope: grant.scopes.join(" ") };
  }
  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _verifier?: string, redirectUri?: string, resource?: URL) {
    if (resource?.href !== this.resource) throw new InvalidTargetError("Resource mismatch.");
    const conn = await this.db.connect();
    try {
      await conn.query("BEGIN");
      const row = (await conn.query(`SELECT a.*,g.expires_at AS grant_expires_at,g.revoked_at,g.owner_id,g.scopes,g.resources
        FROM mcp_authorizations a JOIN mcp_grants g ON g.id=a.grant_id
        WHERE a.code_hash=$1 AND a.client_id=$2 FOR UPDATE OF a,g`, [digest(code), client.client_id])).rows[0];
      if (!row || row.resource !== this.resource || row.params.redirectUri !== redirectUri || row.consumed_at ||
          row.revoked_at || new Date(row.expires_at).getTime() <= Date.now() || new Date(row.grant_expires_at).getTime() <= Date.now()) throw new InvalidGrantError("Authorization expired or already used.");
      await conn.query("UPDATE mcp_authorizations SET consumed_at=now() WHERE id=$1", [row.id]);
      const tokens = await this.issue(conn, { ...row, id: row.grant_id, expires_at: row.grant_expires_at });
      await conn.query("COMMIT"); return tokens;
    } catch (error) { await conn.query("ROLLBACK"); throw error; }
    finally { conn.release(); }
  }
  async exchangeRefreshToken(client: OAuthClientInformationFull, token: string, scopes?: string[], resource?: URL) {
    if (resource?.href !== this.resource) throw new InvalidTargetError("Resource mismatch.");
    const conn = await this.db.connect();
    try {
      await conn.query("BEGIN");
      const row = (await conn.query(`SELECT t.consumed_at,t.expires_at AS token_expires_at,t.scopes AS token_scopes,g.* FROM mcp_tokens t JOIN mcp_grants g ON g.id=t.grant_id
        WHERE t.hash=$1 AND t.kind='refresh' AND g.client_id=$2
        AND EXISTS(SELECT 1 FROM mcp_authorizations a WHERE a.grant_id=g.id AND a.resource=$3)
        FOR UPDATE OF t,g`, [digest(token), client.client_id, this.resource])).rows[0];
      if (row?.consumed_at) {
        await conn.query("UPDATE mcp_grants SET revoked_at=now() WHERE id=$1", [row.id]);
        await conn.query("COMMIT");
        throw new InvalidGrantError("Refresh token reuse revoked this connection.");
      }
      if (!row || row.revoked_at || new Date(row.token_expires_at).getTime() <= Date.now() ||
          new Date(row.expires_at).getTime() <= Date.now()) throw new InvalidGrantError("Connection expired.");
      if (scopes?.some(s => !row.scopes.includes(s) || !row.token_scopes.includes(s))) throw new InvalidScopeError("Reconnect to add permissions.");
      await conn.query("UPDATE mcp_tokens SET consumed_at=now() WHERE hash=$1", [digest(token)]);
      const tokens = await this.issue(conn, { ...row, scopes: scopes || row.token_scopes });
      await conn.query("COMMIT"); return tokens;
    } catch (error) { await conn.query("ROLLBACK"); throw error; }
    finally { conn.release(); }
  }
  async grant(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new InvalidTokenError("Invalid MCP access token.");
    const row = (await this.db.query(`SELECT g.*,t.scopes AS token_scopes FROM mcp_tokens t JOIN mcp_grants g ON g.id=t.grant_id
      JOIN users u ON u.id=g.owner_id WHERE t.hash=$1 AND t.kind='access' AND t.consumed_at IS NULL AND t.expires_at>now()
      AND g.expires_at>now() AND g.revoked_at IS NULL AND u.email_verified IS NOT NULL
      AND EXISTS (SELECT 1 FROM mcp_authorizations a WHERE a.grant_id=g.id AND a.resource=$2)`, [digest(token), this.resource])).rows[0] as McpGrant | undefined;
    if (!row) throw new InvalidTokenError("Connection expired or revoked.");
    return { ...row, scopes: row.scopes.filter(s => (row as McpGrant & { token_scopes: string[] }).token_scopes.includes(s)) };
  }
  async verifyAccessToken(token: string) {
    const g = await this.grant(token);
    return { token, clientId: g.client_id, scopes: g.scopes, expiresAt: Math.floor(new Date(g.expires_at).getTime()/1000), resource: new URL(this.resource), extra: { grantId: g.id } };
  }
  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest) {
    await this.db.query(`UPDATE mcp_grants SET revoked_at=now() WHERE client_id=$1
      AND id IN (SELECT grant_id FROM mcp_tokens WHERE hash=$2)`, [client.client_id, digest(request.token)]);
  }
}
