import { siteManifestSchema, type SiteManifest } from "@shared/site-harness/catalog";

export type BuilderStatus = "local" | "unsaved" | "saving" | "saved" | "failed" | "conflict" | "publishing" | "published";

export function deriveStatus(s: {
  siteId: number; dirty: boolean; saving: boolean; failed: boolean; conflict: boolean;
  publishing: boolean; publishedConfirmed: boolean; revision: string;
}): BuilderStatus {
  if (s.publishing) return "publishing";
  if (s.conflict) return "conflict";
  if (s.saving) return "saving";
  if (s.failed) return "failed";
  if (!s.siteId) return "local";
  if (s.dirty || !s.revision) return "unsaved";
  // Saved is only claimed after the server confirmed a revision for this exact draft.
  return s.publishedConfirmed ? "published" : "saved";
}

export const STATUS_KEY: Record<BuilderStatus, string> = {
  local: "tpl.status.local", unsaved: "tpl.status.unsaved", saving: "tpl.status.saving", saved: "tpl.status.saved",
  failed: "tpl.status.failed", conflict: "tpl.status.conflict", publishing: "tpl.status.publishing", published: "tpl.status.published",
};

const LABELS: Partial<Record<keyof SiteManifest, string>> = {
  name: "Brand name", headline: "Headline", subtitle: "Subtitle", footerText: "Footer text", contactEmail: "Contact email",
  palette: "Palette", accent: "Accent", font: "Font", header: "Header", footer: "Footer", featureLayout: "Feature layout",
  sections: "Sections", features: "Features", images: "Images", posts: "Articles", formId: "Form", plusCode: "Plus Code", template: "Template", starterId: "Starter",
};
export type FieldChange = { key: string; label: string; before: string; after: string };
const show = (v: unknown) => { const s = v === undefined ? "(none)" : typeof v === "string" ? v : JSON.stringify(v); return s.length > 160 ? s.slice(0, 157) + "..." : s; };

export function diffManifest(a: SiteManifest, b: SiteManifest): FieldChange[] {
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])) as (keyof SiteManifest)[];
  return keys.filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    .map(k => ({ key: k, label: LABELS[k] || k, before: show(a[k]), after: show(b[k]) }));
}

export type SuggestionCheck = { ok: true; manifest: SiteManifest; changes: FieldChange[] } | { ok: false; reason: string };

/** Validate an AI proposal before it can be applied to the draft. Nothing is saved here. */
export function checkSuggestion(input: {
  response: { conversationId: number; expectedRevision: string; manifestJson: string };
  siteId: number; revisionAtRequest: string; currentRevision: string;
  draftAtRequest: SiteManifest; currentDraft: SiteManifest | null;
}): SuggestionCheck {
  const { response: r } = input;
  if (r.conversationId !== input.siteId) return { ok: false, reason: "The suggestion belongs to a different workspace." };
  if (r.expectedRevision !== input.revisionAtRequest || input.currentRevision !== input.revisionAtRequest)
    return { ok: false, reason: "The saved version changed since you asked. Ask again." };
  if (!input.currentDraft || JSON.stringify(input.currentDraft) !== JSON.stringify(input.draftAtRequest))
    return { ok: false, reason: "You edited the draft while waiting. Ask again so nothing is overwritten." };
  let parsed: unknown;
  try { parsed = JSON.parse(r.manifestJson); } catch { return { ok: false, reason: "The suggestion was unreadable." }; }
  const m = siteManifestSchema.safeParse(parsed);
  if (!m.success) return { ok: false, reason: "The suggestion did not pass site checks." };
  const changes = diffManifest(input.draftAtRequest, m.data);
  if (!changes.length) return { ok: false, reason: "The suggestion made no changes." };
  return { ok: true, manifest: m.data, changes };
}
