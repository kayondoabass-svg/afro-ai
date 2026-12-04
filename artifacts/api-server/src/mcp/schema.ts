import type { Pool } from "pg";
export const MCP_SCHEMA = `
CREATE TABLE IF NOT EXISTS mcp_clients (
 id TEXT PRIMARY KEY, metadata JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mcp_grants (
 id UUID PRIMARY KEY, owner_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE, client_id TEXT NOT NULL REFERENCES mcp_clients(id),
 scopes TEXT[] NOT NULL, resources JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS mcp_authorizations (
 id UUID PRIMARY KEY, client_id TEXT NOT NULL REFERENCES mcp_clients(id), params JSONB NOT NULL,
 resource TEXT NOT NULL, code_hash TEXT UNIQUE, grant_id UUID REFERENCES mcp_grants(id) ON DELETE CASCADE,
 consumed_at TIMESTAMPTZ, expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS mcp_tokens (
 hash TEXT PRIMARY KEY, grant_id UUID NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE, scopes TEXT[] NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('access','refresh')),
 expires_at TIMESTAMPTZ NOT NULL, consumed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS mcp_operations (
 id UUID PRIMARY KEY, grant_id UUID NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE, owner_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 idempotency_key TEXT NOT NULL, fingerprint TEXT NOT NULL, tool TEXT NOT NULL, args JSONB NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', outcome JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ NOT NULL, approved_at TIMESTAMPTZ, finished_at TIMESTAMPTZ,
 UNIQUE(grant_id,idempotency_key)
);
CREATE TABLE IF NOT EXISTS mcp_request_buckets (
 owner_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE, minute_start TIMESTAMPTZ NOT NULL, requests INTEGER NOT NULL,
 PRIMARY KEY(owner_id,minute_start)
);
CREATE INDEX IF NOT EXISTS mcp_bucket_expiry ON mcp_request_buckets(minute_start);
CREATE TABLE IF NOT EXISTS mcp_public_buckets (
 identity_hash TEXT NOT NULL, minute_start TIMESTAMPTZ NOT NULL, requests INTEGER NOT NULL,
 PRIMARY KEY(identity_hash,minute_start)
);
CREATE INDEX IF NOT EXISTS mcp_owner_grants ON mcp_grants(owner_id,created_at);
CREATE INDEX IF NOT EXISTS mcp_owner_operations ON mcp_operations(owner_id,created_at);
CREATE INDEX IF NOT EXISTS mcp_token_grant ON mcp_tokens(grant_id);
CREATE INDEX IF NOT EXISTS mcp_public_expiry ON mcp_public_buckets(minute_start);
CREATE INDEX IF NOT EXISTS mcp_clients_created ON mcp_clients(created_at);
CREATE INDEX IF NOT EXISTS mcp_authorization_expiry ON mcp_authorizations(expires_at) WHERE grant_id IS NULL;
CREATE INDEX IF NOT EXISTS mcp_token_expiry ON mcp_tokens(expires_at);
CREATE TABLE IF NOT EXISTS chat_mcp_flows (
 state_hash TEXT PRIMARY KEY, owner_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 client_id TEXT NOT NULL REFERENCES mcp_clients(id), origin TEXT NOT NULL,
 verifier TEXT NOT NULL, return_to TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, consumed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS chat_mcp_bindings (
 owner_id VARCHAR PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 grant_id UUID NOT NULL UNIQUE REFERENCES mcp_grants(id) ON DELETE CASCADE,
 origin TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE chat_mcp_flows ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS chat_mcp_turns (
 id UUID PRIMARY KEY, owner_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 grant_id UUID NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
 request_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running',
 attempted BOOLEAN NOT NULL DEFAULT false, reply TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS chat_mcp_turn_owner ON chat_mcp_turns(owner_id,conversation_id,created_at);
CREATE INDEX IF NOT EXISTS chat_mcp_flow_expiry ON chat_mcp_flows(expires_at);
`;
export async function prepareMcpSchema(db: Pick<Pool, "query">) { await db.query(MCP_SCHEMA); }
