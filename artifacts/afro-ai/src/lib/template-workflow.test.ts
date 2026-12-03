import { describe, it, expect } from "vitest";
import { createStarter, starters } from "@shared/site-harness/catalog";
import { parseDraftFile, readDraft, writeDraft, newImportKey, DRAFT_TTL_MS, slotKey } from "./template-draft-storage";
import { decideConversation, decideProject, workspaceHref, isSafeInternalHref } from "./workspace-routing";
import { deriveStatus, checkSuggestion } from "./template-status";

class Mem implements Storage {
  m = new Map<string, string>(); fail = false;
  get length() { return this.m.size; }
  clear() { this.m.clear(); } key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; } removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { if (this.fail) throw new Error("quota"); this.m.set(k, v); }
}
const ws = (editor: "structured" | "legacy" | "fullstack" | "mobile", href = "/x") => ({ projectId: 7, conversationId: 9, editor, href, name: "n" });

describe("workspace routing", () => {
  it("routes structured to the server href before chat", () => {
    expect(decideConversation({ ws: ws("structured", "/template-builder?site=9") })).toEqual({ kind: "navigate", href: "/template-builder?site=9" });
    expect(decideConversation({ ws: ws("legacy") })).toEqual({ kind: "chat", conversationId: 9, projectId: 7 });
  });
  it("keeps projectless legacy chats and never creates on read errors", () => {
    expect(decideConversation({ error: { status: 404 } }).kind).toBe("error");
    expect(decideConversation({ error: { status: 422 } }).kind).toBe("error");
    expect(decideConversation({ ws: { projectId: 0, conversationId: 4, editor: "legacy", href: "/chat?conversation=4", name: "" } })).toEqual({ kind: "chat", conversationId: 4, projectId: null });
    expect(decideConversation({ error: { status: 500, message: "x" } }).kind).toBe("error");
    expect(decideProject({ error: { status: 404 } }).kind).toBe("error");
  });
  it("rejects unsafe hrefs", () => {
    expect(isSafeInternalHref("//evil.com")).toBe(false);
    expect(workspaceHref(ws("structured", "https://evil.com"))).toBe("/template-builder?site=9");
  });
});

describe("draft storage", () => {
  const m = createStarter("restaurant", "Mama Kitchen");
  it("round-trips, scopes by owner, expires after seven days", () => {
    const s = new Mem(); const key = newImportKey();
    expect(writeDraft({ owner: "anon", site: "new" }, m, { importKey: key }, 0, s)).toEqual({ ok: true });
    expect(readDraft({ owner: "anon", site: "new" }, 1, s)?.importKey).toBe(key);
    expect(readDraft({ owner: "u:2", site: "new" }, 1, s)).toBeNull();
    expect(readDraft({ owner: "anon", site: "new" }, DRAFT_TTL_MS + 1, s)).toBeNull();
  });
  it("reports blocked and oversized storage, drops tampered records", () => {
    const s = new Mem(); s.fail = true;
    expect(writeDraft({ owner: "anon", site: "new" }, m, { importKey: newImportKey() }, 0, s)).toEqual({ ok: false, reason: "blocked" });
    const big = { ...m, posts: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, title: "t", summary: "s", body: "\"".repeat(12000) })) };
    expect(writeDraft({ owner: "anon", site: "new" }, big, { importKey: newImportKey() }, 0, new Mem())).toEqual({ ok: false, reason: "too-large" });
    const t = new Mem(); t.setItem(slotKey({ owner: "anon", site: "new" }), JSON.stringify({ v: 1, manifest: { bad: 1 } }));
    expect(readDraft({ owner: "anon", site: "new" }, 0, t)).toBeNull();
  });
  it("has 21 starters", () => expect(starters).toHaveLength(21));
});

describe("status and suggestions", () => {
  const base = { siteId: 1, dirty: false, saving: false, failed: false, conflict: false, publishing: false, publishedConfirmed: false, revision: "r1" };
  it("never claims saved while dirty or without a revision", () => {
    expect(deriveStatus({ ...base, siteId: 0 })).toBe("local");
    expect(deriveStatus({ ...base, dirty: true })).toBe("unsaved");
    expect(deriveStatus({ ...base, revision: "" })).toBe("unsaved");
    expect(deriveStatus({ ...base, conflict: true, saving: true })).toBe("conflict");
    expect(deriveStatus(base)).toBe("saved");
    expect(deriveStatus({ ...base, publishedConfirmed: true })).toBe("published");
  });
  it("rejects stale, mismatched or raced suggestions", () => {
    const d = createStarter("wedding", "A & B");
    const next = { ...d, headline: "Join us" };
    const ok = { response: { conversationId: 1, expectedRevision: "r1", manifestJson: JSON.stringify(next) }, siteId: 1, revisionAtRequest: "r1", currentRevision: "r1", draftAtRequest: d, currentDraft: d };
    const res = checkSuggestion(ok);
    expect(res.ok && res.changes.map(c => c.key)).toEqual(["headline"]);
    expect(checkSuggestion({ ...ok, siteId: 2 }).ok).toBe(false);
    expect(checkSuggestion({ ...ok, currentRevision: "r2" }).ok).toBe(false);
    expect(checkSuggestion({ ...ok, currentDraft: { ...d, name: "C" } }).ok).toBe(false);
    expect(checkSuggestion({ ...ok, response: { ...ok.response, manifestJson: "{}" } }).ok).toBe(false);
  });
});

describe("draft file import", () => {
  const m = createStarter("restaurant", "Mama Kitchen");
  it("accepts downloaded drafts, strips account-bound ids, bounds size", () => {
    const withForm = { ...m, formId: 4412 };
    const out = parseDraftFile(JSON.stringify({ v: 1, manifest: withForm }));
    expect(out).not.toBeNull();
    expect((out as Record<string, unknown>).formId).toBeUndefined();
    expect(parseDraftFile(JSON.stringify(m))?.name).toBe("Mama Kitchen");
    expect(parseDraftFile("{bad")).toBeNull();
    expect(parseDraftFile(JSON.stringify({ v: 99, manifest: m }))).toBeNull();
    expect(parseDraftFile(" ".repeat(130 * 1024))).toBeNull();
  });
});
