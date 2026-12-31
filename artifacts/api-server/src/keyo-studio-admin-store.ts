import { pool } from "./db";

export interface KeyoInvite {
  email: string; createdAt: string;
  emailStatus?: string | null; emailSentAt?: string | null; lastSeenAt?: string | null; active?: boolean;
}
export interface KeyoAdminStore {
  hasInvite(email: string): Promise<boolean>;
  listInvites(): Promise<KeyoInvite[]>;
  grant(email: string, actor: string): Promise<void>;
  revoke(email: string): Promise<void>;
  /** Reserves one invitation email; false if not invited or emailed in the last minute. */
  claimEmail(email: string): Promise<boolean>;
  setEmailStatus(email: string, status: string): Promise<void>;
  touch(userId: string, email: string): Promise<void>;
  leave(userId: string): Promise<void>;
  activeCount(founderEmail: string): Promise<number>;
}

let ready: Promise<void> | undefined;
function ensureTables() {
  ready ??= pool.query(`
    CREATE TABLE IF NOT EXISTS keyo_studio_invites (
      email TEXT PRIMARY KEY, created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS keyo_studio_presence (
      user_id TEXT PRIMARY KEY, email TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    );
    ALTER TABLE keyo_studio_invites
      ADD COLUMN IF NOT EXISTS email_status TEXT,
      ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
  `).then(() => undefined).catch(error => { ready = undefined; throw error; });
  return ready;
}

export const keyoAdminStore: KeyoAdminStore = {
  async hasInvite(email) {
    await ensureTables();
    const result = await pool.query("SELECT 1 FROM keyo_studio_invites WHERE email = $1", [email]);
    return result.rowCount === 1;
  },
  async listInvites() {
    await ensureTables();
    const result = await pool.query(`SELECT i.email, i.created_at AS "createdAt", i.email_status AS "emailStatus",
      i.email_sent_at AS "emailSentAt", i.last_seen_at AS "lastSeenAt",
      EXISTS (SELECT 1 FROM keyo_studio_presence p WHERE p.email=i.email AND p.expires_at > now()) AS active
      FROM keyo_studio_invites i ORDER BY i.created_at DESC`);
    const iso = (value: Date | null) => value ? new Date(value).toISOString() : null;
    return result.rows.map(row => ({ ...row, createdAt: iso(row.createdAt)!, emailSentAt: iso(row.emailSentAt), lastSeenAt: iso(row.lastSeenAt) }));
  },
  async grant(email, actor) {
    await ensureTables();
    await pool.query("INSERT INTO keyo_studio_invites(email, created_by) VALUES($1, $2) ON CONFLICT(email) DO NOTHING", [email, actor]);
  },
  async revoke(email) {
    await ensureTables();
    await pool.query("DELETE FROM keyo_studio_invites WHERE email = $1", [email]);
  },
  async claimEmail(email) {
    await ensureTables();
    const result = await pool.query(`UPDATE keyo_studio_invites SET email_sent_at=now(), email_status='sending'
      WHERE email=$1 AND (email_sent_at IS NULL OR email_sent_at < now() - interval '60 seconds')`, [email]);
    return result.rowCount === 1;
  },
  async setEmailStatus(email, status) {
    await ensureTables();
    await pool.query("UPDATE keyo_studio_invites SET email_status=$2 WHERE email=$1", [email, status]);
  },
  async touch(userId, email) {
    await ensureTables();
    // Only the latest visit is kept, for invitation status.
    await pool.query("UPDATE keyo_studio_invites SET last_seen_at=now() WHERE email=$1", [email]);
    // Expired rows are removed so presence does not become activity history.
    await pool.query("DELETE FROM keyo_studio_presence WHERE expires_at <= now()");
    await pool.query(`INSERT INTO keyo_studio_presence(user_id,email,expires_at)
      VALUES($1,$2,now() + interval '90 seconds')
      ON CONFLICT(user_id) DO UPDATE SET email=EXCLUDED.email, expires_at=EXCLUDED.expires_at`, [userId, email]);
  },
  async leave(userId) {
    await ensureTables();
    await pool.query("DELETE FROM keyo_studio_presence WHERE user_id = $1", [userId]);
  },
  async activeCount(founderEmail) {
    await ensureTables();
    const result = await pool.query(`SELECT count(*)::int AS count FROM keyo_studio_presence p
      WHERE p.expires_at > now() AND (p.email=$1 OR EXISTS
        (SELECT 1 FROM keyo_studio_invites i WHERE i.email=p.email))`, [founderEmail]);
    return result.rows[0].count;
  },
};
