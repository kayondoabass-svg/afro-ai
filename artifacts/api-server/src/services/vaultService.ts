import crypto from "crypto";
import { pool } from "../db";

const ALGORITHM = "aes-256-gcm";
const KEY_NAME_RE = /^[A-Z_][A-Z0-9_]{0,127}$/;

let warnedFallback = false;

function getMasterKey(): Buffer {
  const rawHex = (process.env.VAULT_MASTER_KEY || "").trim();
  if (rawHex.length === 64 && /^[0-9a-fA-F]{64}$/.test(rawHex)) {
    return Buffer.from(rawHex, "hex");
  }
  const fallbackSecret = process.env.SESSION_SECRET || "";
  if (fallbackSecret.length >= 16) {
    if (!warnedFallback) {
      warnedFallback = true;
      console.warn(
        "[Vault] VAULT_MASTER_KEY not set (64-char hex); deriving master key from SESSION_SECRET via HKDF. Set VAULT_MASTER_KEY in production for key separation.",
      );
    }
    return Buffer.from(
      crypto.hkdfSync("sha256", Buffer.from(fallbackSecret, "utf8"), Buffer.from("afro-ai-vault-v1"), Buffer.from("dek-wrapping"), 32),
    );
  }
  if (process.env.NODE_ENV === "test" || process.env.VITEST) {
    return crypto.createHash("sha256").update("afro-ai-test-vault-master-key").digest();
  }
  throw new Error("VAULT_MASTER_KEY must be a 64-character hex string (32 bytes).");
}

function encryptBuffer(plainBuffer: Buffer, keyBuffer: Buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, keyBuffer, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString("hex"),
    iv: iv.toString("hex"),
    authTag: authTag.toString("hex"),
  };
}

function decryptBuffer(ciphertextHex: string, ivHex: string, authTagHex: string, keyBuffer: Buffer): Buffer {
  const decipher = crypto.createDecipheriv(ALGORITHM, keyBuffer, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, "hex")),
    decipher.final(),
  ]);
}

export interface ProjectVaultRow {
  id: number;
  user_id: string;
  name?: string;
  encrypted_dek: string | null;
  dek_iv: string | null;
  dek_auth_tag: string | null;
}

export interface EncryptedSecretRow {
  id?: number;
  key: string;
  encrypted_value: string | null;
  iv: string | null;
  auth_tag: string | null;
  value?: string | null;
}

export function normalizeSecretKeyName(raw: unknown): string {
  const clean = typeof raw === "string" ? raw.trim().toUpperCase().replace(/\s+/g, "_") : "";
  if (!KEY_NAME_RE.test(clean)) {
    throw new Error("Key name must start with a letter or underscore and use only A-Z, 0-9, and underscores (max 128 chars).");
  }
  return clean;
}

/** Generate a fresh 256-bit DEK for a project and wrap it with the master key. */
export function generateProjectVaultKey() {
  const rawDek = crypto.randomBytes(32);
  const wrapped = encryptBuffer(rawDek, getMasterKey());
  return {
    encrypted_dek: wrapped.ciphertext,
    dek_iv: wrapped.iv,
    dek_auth_tag: wrapped.authTag,
  };
}

export function unwrapProjectDek(projectRow: ProjectVaultRow): Buffer {
  if (!projectRow.encrypted_dek || !projectRow.dek_iv || !projectRow.dek_auth_tag) {
    throw new Error("Project vault key is not initialized.");
  }
  return decryptBuffer(projectRow.encrypted_dek, projectRow.dek_iv, projectRow.dek_auth_tag, getMasterKey());
}

/** Encrypt a secret value using that project's unique DEK. */
export function encryptProjectSecret(plainTextValue: string, projectRow: ProjectVaultRow) {
  const projectDek = unwrapProjectDek(projectRow);
  const encrypted = encryptBuffer(Buffer.from(plainTextValue, "utf8"), projectDek);
  return {
    encrypted_value: encrypted.ciphertext,
    iv: encrypted.iv,
    auth_tag: encrypted.authTag,
  };
}

/** Encrypt a user-scoped (non-project / app / global) secret using a per-user derived key. */
export function encryptUserScopedSecret(plainTextValue: string, userId: string) {
  const userKey = Buffer.from(
    crypto.hkdfSync("sha256", getMasterKey(), Buffer.from(`afro-ai-user-secret:${userId}`), Buffer.from("user-secret-v1"), 32),
  );
  const encrypted = encryptBuffer(Buffer.from(plainTextValue, "utf8"), userKey);
  return {
    encrypted_value: encrypted.ciphertext,
    iv: encrypted.iv,
    auth_tag: encrypted.authTag,
  };
}

/** Decrypt all secrets for a project — ONLY for isolated server/shell runtime injection, NEVER for UI. */
export function decryptAllProjectSecrets(secretRows: EncryptedSecretRow[], projectRow: ProjectVaultRow): Record<string, string> {
  const projectDek = unwrapProjectDek(projectRow);
  const envMap: Record<string, string> = {};
  for (const row of secretRows) {
    if (row.encrypted_value && row.iv && row.auth_tag) {
      const plain = decryptBuffer(row.encrypted_value, row.iv, row.auth_tag, projectDek);
      envMap[row.key] = plain.toString("utf8");
    } else if (row.value && row.value !== "[encrypted]") {
      // Legacy plaintext fallback for rows created prior to envelope encryption rollout
      envMap[row.key] = row.value;
    }
  }
  return envMap;
}

/** Idempotent additive schema migration for multi-tenant per-project Secret Box. */
export async function ensureSecretBoxSchema(): Promise<void> {
  await pool.query(`
    ALTER TABLE projects
      ADD COLUMN IF NOT EXISTS encrypted_dek TEXT,
      ADD COLUMN IF NOT EXISTS dek_iv VARCHAR(64),
      ADD COLUMN IF NOT EXISTS dek_auth_tag VARCHAR(64);
  `);
  await pool.query(`
    ALTER TABLE app_secrets
      ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS encrypted_value TEXT,
      ADD COLUMN IF NOT EXISTS iv VARCHAR(64),
      ADD COLUMN IF NOT EXISTS auth_tag VARCHAR(64),
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL;
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS app_secrets_project_key_uidx
      ON app_secrets (project_id, key)
      WHERE project_id IS NOT NULL;
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS app_secrets_project_id_idx
      ON app_secrets (project_id);
  `);
}

/** Verify project ownership and lazily initialize the project's unique wrapped DEK if missing. */
export async function getOrInitOwnedProjectVault(projectId: number, userId: string): Promise<ProjectVaultRow | null> {
  const res = await pool.query<ProjectVaultRow>(
    `SELECT id, user_id, name, encrypted_dek, dek_iv, dek_auth_tag
     FROM projects
     WHERE id = $1 AND user_id = $2`,
    [projectId, userId],
  );
  const row = res.rows[0];
  if (!row) return null;

  if (!row.encrypted_dek || !row.dek_iv || !row.dek_auth_tag) {
    const vaultKey = generateProjectVaultKey();
    const updated = await pool.query<ProjectVaultRow>(
      `UPDATE projects
       SET encrypted_dek = $1, dek_iv = $2, dek_auth_tag = $3
       WHERE id = $4 AND user_id = $5 AND encrypted_dek IS NULL
       RETURNING id, user_id, name, encrypted_dek, dek_iv, dek_auth_tag`,
      [vaultKey.encrypted_dek, vaultKey.dek_iv, vaultKey.dek_auth_tag, projectId, userId],
    );
    if (updated.rows[0]) return updated.rows[0];
    // Concurrent init won the race — re-read
    const reread = await pool.query<ProjectVaultRow>(
      `SELECT id, user_id, name, encrypted_dek, dek_iv, dek_auth_tag FROM projects WHERE id = $1 AND user_id = $2`,
      [projectId, userId],
    );
    return reread.rows[0] || null;
  }

  return row;
}

/** Load decrypted project secrets for isolated server/shell execution ONLY. */
export async function getProjectRuntimeSecrets(projectId: number, userId: string): Promise<Record<string, string>> {
  const project = await getOrInitOwnedProjectVault(projectId, userId);
  if (!project) {
    throw new Error("Forbidden: you do not own this project.");
  }
  const secRes = await pool.query<EncryptedSecretRow>(
    `SELECT key, encrypted_value, iv, auth_tag, value
     FROM app_secrets
     WHERE project_id = $1 AND user_id = $2`,
    [projectId, userId],
  );
  return decryptAllProjectSecrets(secRes.rows, project);
}
