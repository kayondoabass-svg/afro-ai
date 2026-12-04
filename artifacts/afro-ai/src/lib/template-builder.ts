import { siteManifestSchema, type SiteManifest } from "@shared/site-harness/catalog";

export const MAX_IMAGES = 8;

export function parseManifest(json: string): SiteManifest | null {
  try {
    const parsed = siteManifestSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function validateDraft(m: SiteManifest): string[] {
  const r = siteManifestSchema.safeParse(m);
  if (r.success) return [];
  return r.error.issues.map(i => `${i.path.join(".") || "site"}: ${i.message}`);
}

export function moveItem<T>(list: readonly T[], index: number, delta: number): T[] {
  const next = [...list];
  const to = index + delta;
  if (to < 0 || to >= next.length) return next;
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export function newPostId(existing: { id: string }[]): string {
  let n = existing.length + 1;
  while (existing.some(p => p.id === `article-${n}`)) n++;
  return `article-${n}`;
}

export function sameManifest(a: SiteManifest | null, b: SiteManifest | null): boolean {
  // Optional fields are appended by editor controls but reordered by Zod on
  // the server. Compare values, not object insertion order; array order still
  // matters for sections, photos, features and posts.
  const canonical = (value: SiteManifest | null) => JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item);
  return canonical(a) === canonical(b);
}

export type PublishEvent =
  | { type: "result"; url: string }
  | { type: "error"; message: string }
  | { type: "step"; detail?: string; step?: string; status?: string };

/** Parse complete SSE lines from a buffer; returns events and the remaining partial buffer. */
export function parseSseChunk(buffer: string): { events: PublishEvent[]; rest: string } {
  const lines = buffer.split(/\r?\n/);
  const rest = lines.pop() ?? "";
  const events: PublishEvent[] = [];
  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    try {
      const data = JSON.parse(line.slice(5).trim());
      if (data?.type === "result" && typeof data.url === "string") events.push({ type: "result", url: data.url });
      else if (data?.type === "error") events.push({ type: "error", message: String(data.message || "Publishing failed.") });
      else if (data?.type === "step") events.push({ type: "step", step: data.step, status: data.status, detail: data.detail });
    } catch { /* ignore malformed line */ }
  }
  return { events, rest };
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

export function isConflict(err: unknown): boolean {
  const e = err as { status?: number; response?: { status?: number } } | null;
  return e?.status === 409 || e?.response?.status === 409;
}

export function errorMessage(err: unknown): string {
  const e = err as { data?: { error?: string; message?: string }; message?: string } | null;
  return e?.data?.error || e?.data?.message || e?.message || "Something went wrong.";
}
