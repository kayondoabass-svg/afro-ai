import { siteManifestSchema, stockIllustrations, type SiteManifest } from "@shared/site-harness/catalog";

/**
 * Versioned, bounded, schema-validated local drafts for the Template Builder.
 * Slots are scoped by owner ("anon" or an account key) and by workspace
 * ("new" for a not-yet-created project, or the numeric conversation id), so
 * switching accounts can never surface another account's draft.
 * Numeric project ids are never generated here; only a UUID importKey that
 * lets the server de-duplicate a create request.
 */
export const DRAFT_VERSION = 1;
export const DRAFT_MAX_BYTES = 120_000;
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PREFIX = "afro.templateDraft.v1";

export type DraftSlot = { owner: string; site: number | "new" };
export type StoredDraft = {
  v: typeof DRAFT_VERSION;
  owner: string;
  site: number | "new";
  importKey: string;
  baseRevision?: string;
  savedAt: number;
  expiresAt: number;
  manifest: SiteManifest;
};
export type SaveResult = { ok: true } | { ok: false; reason: "too-large" | "blocked" | "invalid" };

export const ownerKey = (userKey: string) => (userKey ? `u:${userKey}` : "anon");
export const slotKey = ({ owner, site }: DraftSlot) => `${PREFIX}:${owner}:${site}`;

export function newImportKey(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map(x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function store(): Storage | null {
  try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; }
}

export function readDraft(slot: DraftSlot, now = Date.now(), s: Storage | null = store()): StoredDraft | null {
  if (!s) return null;
  let raw: string | null;
  try { raw = s.getItem(slotKey(slot)); } catch { return null; }
  if (!raw) return null;
  if (raw.length > DRAFT_MAX_BYTES) { try { s.removeItem(slotKey(slot)); } catch { /* ignore */ } return null; }
  try {
    const d = JSON.parse(raw) as StoredDraft;
    const m = siteManifestSchema.safeParse(d?.manifest);
    const valid = d && d.v === DRAFT_VERSION && d.owner === slot.owner && d.site === slot.site
      && typeof d.importKey === "string" && UUID.test(d.importKey) && typeof d.expiresAt === "number" && m.success;
    if (!valid || d.expiresAt <= now) { s.removeItem(slotKey(slot)); return null; }
    return { ...d, manifest: m.data };
  } catch {
    try { s.removeItem(slotKey(slot)); } catch { /* ignore */ }
    return null;
  }
}

export function writeDraft(
  slot: DraftSlot, manifest: SiteManifest, meta: { importKey: string; baseRevision?: string },
  now = Date.now(), s: Storage | null = store(),
): SaveResult {
  if (!siteManifestSchema.safeParse(manifest).success) return { ok: false, reason: "invalid" };
  const rec: StoredDraft = {
    v: DRAFT_VERSION, owner: slot.owner, site: slot.site, importKey: meta.importKey,
    baseRevision: meta.baseRevision, savedAt: now, expiresAt: now + DRAFT_TTL_MS, manifest,
  };
  const raw = JSON.stringify(rec);
  if (raw.length > DRAFT_MAX_BYTES) return { ok: false, reason: "too-large" };
  if (!s) return { ok: false, reason: "blocked" };
  try { s.setItem(slotKey(slot), raw); return { ok: true }; } catch { return { ok: false, reason: "blocked" }; }
}

export function clearDraft(slot: DraftSlot, s: Storage | null = store()) {
  try { s?.removeItem(slotKey(slot)); } catch { /* ignore */ }
}

export function downloadManifest(manifest: SiteManifest, filename: string) {
  const blob = new Blob([JSON.stringify({ v: DRAFT_VERSION, manifest }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/**
 * Parse a downloaded draft file ({v, manifest} or a bare manifest). Bounded to
 * DRAFT_MAX_BYTES and schema-validated. Account-bound references (form ids,
 * project image ids) are dropped so a file can never attach another
 * account's resources; only built-in illustrations survive.
 */
export function parseDraftFile(text: string): SiteManifest | null {
  if (typeof text !== "string" || text.length > DRAFT_MAX_BYTES) return null;
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  const candidate = raw && typeof raw === "object" && "manifest" in (raw as object)
    ? (raw as { v?: unknown; manifest: unknown }).v === DRAFT_VERSION ? (raw as { manifest: unknown }).manifest : null
    : raw;
  const parsed = siteManifestSchema.safeParse(candidate);
  if (!parsed.success) return null;
  const builtIn = new Set<string>(stockIllustrations.map(i => i.id));
  const { formId: _formId, ...rest } = parsed.data;
  void _formId;
  const clean = { ...rest, images: rest.images.filter(i => builtIn.has(i.id)) };
  const again = siteManifestSchema.safeParse(clean);
  return again.success ? again.data : null;
}
