import type { Express } from "express";
import express from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { pool } from "./db";
// @ts-ignore Plain JavaScript shipped with KEYO
import { MODEL_CATALOG } from "../packages/keyo-studio/src/model-catalog.mjs";
// @ts-ignore Plain JavaScript shipped with KEYO
import { PORTABLE_CATALOG } from "../packages/keyo-studio/src/portable-catalog.mjs";
import { KEYO_CHANNELS, KEYO_COUNTRY_THRESHOLD, KEYO_SYSTEMS, type KeyoModelBreakdown } from "../shared/keyo-model-downloads";

// Format comes from the pinned catalogue, never from the sender.
const formats = new Map<string, string>([...MODEL_CATALOG, ...PORTABLE_CATALOG].map((model: any) =>
  [model.id, model.files.some((f: any) => f.name.endsWith(".gguf")) ? "GGUF" : "Safetensors"]));
// strict(): a path, filename or prompt cannot be slipped into a report.
const report = z.object({
  modelId: z.string().refine(id => formats.has(id)),
  channel: z.enum(KEYO_CHANNELS), os: z.enum(KEYO_SYSTEMS), shareCountry: z.boolean(),
}).strict();

export interface KeyoModelStore {
  record(entry: { modelId: string; format: string; channel: string; os: string; country: string | null }): Promise<void>;
  summary(): Promise<KeyoModelBreakdown>;
}

let ready: Promise<unknown> | undefined;
function ensure() {
  // Country totals are deliberately not linked to model, system or day.
  ready ??= pool.query(`
    CREATE TABLE IF NOT EXISTS keyo_model_download_tracking (
      id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id), started_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    INSERT INTO keyo_model_download_tracking(id) VALUES(true) ON CONFLICT(id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS keyo_model_downloads (
      day DATE NOT NULL, model_id TEXT NOT NULL, format TEXT NOT NULL, channel TEXT NOT NULL, os TEXT NOT NULL,
      count BIGINT NOT NULL DEFAULT 0, PRIMARY KEY(day,model_id,format,channel,os)
    );
    CREATE TABLE IF NOT EXISTS keyo_model_download_countries (
      country TEXT PRIMARY KEY, count BIGINT NOT NULL DEFAULT 0
    );
  `).catch(error => { ready = undefined; throw error; });
  return ready;
}

export const keyoModelStore: KeyoModelStore = {
  async record({ modelId, format, channel, os, country }) {
    await ensure();
    await pool.query(`INSERT INTO keyo_model_downloads(day,model_id,format,channel,os,count)
      VALUES((now() AT TIME ZONE 'UTC')::date,$1,$2,$3,$4,1)
      ON CONFLICT(day,model_id,format,channel,os) DO UPDATE SET count=keyo_model_downloads.count+1`, [modelId, format, channel, os]);
    if (country) await pool.query(`INSERT INTO keyo_model_download_countries(country,count) VALUES($1,1)
      ON CONFLICT(country) DO UPDATE SET count=keyo_model_download_countries.count+1`, [country]);
  },
  async summary() {
    await ensure();
    const [tracking, rows, countries] = await Promise.all([
      pool.query("SELECT started_at FROM keyo_model_download_tracking WHERE id=true"),
      pool.query(`SELECT model_id AS "modelId", format, channel, os, SUM(count)::int AS total,
        COALESCE(SUM(count) FILTER (WHERE day > (now() AT TIME ZONE 'UTC')::date - 30),0)::int AS last30
        FROM keyo_model_downloads GROUP BY model_id,format,channel,os ORDER BY total DESC, model_id`),
      pool.query("SELECT country, count::int AS count FROM keyo_model_download_countries WHERE count >= $1 ORDER BY count DESC, country", [KEYO_COUNTRY_THRESHOLD]),
    ]);
    return { trackingSince: new Date(tracking.rows[0].started_at).toISOString(),
      total: rows.rows.reduce((sum, row) => sum + row.total, 0), rows: rows.rows, countries: countries.rows };
  },
};

export function registerKeyoModelDownloads(app: Express, store: KeyoModelStore = keyoModelStore) {
  const limiter = rateLimit({ windowMs: 60 * 60_000, max: 20, standardHeaders: true, legacyHeaders: false });
  app.post("/api/keyo-studio/model-downloads", limiter, express.json({ limit: "1kb" }), async (req, res) => {
    const parsed = report.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ message: "Unknown download report." });
    const { shareCountry, ...entry } = parsed.data;
    const header = shareCountry ? String(req.get("cf-ipcountry") || "").toUpperCase() : "";
    // XX = unknown, T1 = Tor.
    const country = /^[A-Z]{2}$/.test(header) && header !== "XX" ? header : null;
    try {
      await store.record({ ...entry, format: formats.get(entry.modelId)!, country });
      res.status(204).end();
    } catch { res.status(503).json({ message: "Counting is unavailable." }); }
  });
}
