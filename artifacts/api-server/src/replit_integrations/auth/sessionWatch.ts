import { d1Query } from "../../d1";

// Same auth database as cloudflare/wrangler.toml; never the project-files database.
const AUTH_DATABASE_ID = "e796b2ab-d062-42c2-8412-7d281e4c0f5d";
export const sessionQuery = (sql: string, params: any[] = []) => d1Query(sql, params, AUTH_DATABASE_ID);
export const SESSION_RECHECK_MS = 10_000;

/** Calls onEnded once if a signed-in session is revoked or expires while a
 *  terminal or stream is still open. Three failed checks in a row also end it. */
export function watchSession(sid: unknown, onEnded: () => void, intervalMs = SESSION_RECHECK_MS): () => void {
  // Every authenticated request carries a session id (see cfAuthBridge).
  if (typeof sid !== "string") return () => {};
  let failures = 0, stopped = false;
  const stop = () => { stopped = true; clearInterval(timer); };
  const timer = setInterval(async () => {
    try {
      const { results } = await sessionQuery("SELECT id FROM device_sessions WHERE id = ? AND revoked_at IS NULL AND expires_at > ?", [sid, Math.floor(Date.now() / 1000)]);
      failures = 0;
      if (results.length) return;
    } catch {
      if (++failures < 3) return;
    }
    if (stopped) return;
    stop();
    onEnded();
  }, intervalMs);
  timer.unref?.();
  return stop;
}

export function disconnectWhenSignedOut(socket: { request: any; disconnect: (close?: boolean) => unknown; on: (event: string, listener: () => void) => unknown }) {
  socket.on("disconnect", watchSession(socket.request?.user?.sid, () => socket.disconnect(true)));
}
