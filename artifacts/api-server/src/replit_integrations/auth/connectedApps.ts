import { sql } from "drizzle-orm";
import { db } from "../../db";

/** Ends every AI-app (MCP) connection of one account. */
export async function revokeConnectedApps(email: string): Promise<void> {
  const ready: any = await db.execute(sql`SELECT to_regclass('mcp_grants') AS name`);
  if (!ready.rows?.[0]?.name) return;
  await db.execute(sql`UPDATE mcp_grants SET revoked_at = now() WHERE revoked_at IS NULL
    AND owner_id IN (SELECT id FROM users WHERE lower(email) = ${email})`);
}
