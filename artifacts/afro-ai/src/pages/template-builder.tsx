import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TemplateCommandBar } from "@/components/template-command-bar";
import { TemplateDesignControls } from "@/components/template-design-controls";
import { TemplateFormSelect } from "@/components/template-form-select";
import { TemplatePlusCode } from "@/components/template-plus-code";
import { TemplateLibrary } from "@/pages/templates";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link, useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetTemplateSiteCatalog, useListTemplateSites, getListTemplateSitesQueryKey, useCreateTemplateSite,
  useGetTemplateSite, getGetTemplateSiteQueryKey, useSaveTemplateSite, getTemplateSite, getExportTemplateSiteUrl,
  proposeTemplateEdit, type TemplateSiteDocument,
} from "@workspace/api-client-react";
import {
  templates, starters, createStarter, palettes, sectionTypes, stockIllustrations, illustrationData, createSite, type SiteManifest, type SiteResources,
} from "@shared/site-harness/catalog";
import { renderSite, checkSite } from "@shared/site-harness/render";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  ArrowDown, ArrowUp, Check, CloudUpload, Download, FileArchive, History, ImagePlus, Globe, Plus, Save, Trash2,
  AlertTriangle, Monitor, Smartphone, FolderOpen, MessageSquare, Search, Loader2, LayoutTemplate, Wand2, X, MoreHorizontal, Eye, PencilLine, FileJson, FileCode2,
} from "lucide-react";
import { readDraft, writeDraft, clearDraft, newImportKey, ownerKey, downloadManifest, type DraftSlot } from "@/lib/template-draft-storage";
import { deriveStatus, STATUS_KEY, diffManifest, checkSuggestion, type FieldChange } from "@/lib/template-status";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { useLanguage } from "@/hooks/use-language";
import { parseDraftFile, DRAFT_MAX_BYTES } from "@/lib/template-draft-storage";
import {
  MAX_IMAGES, parseManifest, validateDraft, moveItem, newPostId, sameManifest, parseSseChunk, slugify, isConflict, errorMessage,
} from "@/lib/template-builder";

type ProjectAsset = { id: string; alt: string };

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, testid }: { value: T; options: readonly T[]; onChange: (v: T) => void; testid: string }) {
  return (
    <div className="inline-flex flex-wrap rounded-md border bg-muted/40 p-0.5">
      {options.map(o => (
        <button key={o} type="button" data-testid={`${testid}-${o}`} onClick={() => onChange(o)}
          className={`px-3 py-1.5 text-xs font-medium capitalize rounded-[5px] transition-colors ${value === o ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
          {o}
        </button>
      ))}
    </div>
  );
}

export default function TemplateBuilderPage() {
  const { user } = useAuth();
  const userKey = user ? String((user as { id?: unknown; email?: unknown }).id ?? (user as { email?: unknown }).email ?? "user") : "";
  const search = useSearch();
  const [, navigate] = useLocation();
  const siteId = Number(new URLSearchParams(search).get("site")) || 0;
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useLanguage();

  // Query keys are scoped by account so one user's cached workspace can never initialise another's editor.
  const ownerScope = userKey || "anon";
  const docKey = (id: number) => [...getGetTemplateSiteQueryKey(id), { owner: ownerScope }] as const;
  const listKey = [...getListTemplateSitesQueryKey(), { owner: ownerScope }] as const;
  const catalog = useGetTemplateSiteCatalog();
  const list = useListTemplateSites({ query: { enabled: !!user, queryKey: listKey } });
  const doc = useGetTemplateSite(siteId, { query: { enabled: !!user && !!siteId, queryKey: docKey(siteId) } });
  const createWs = useCreateTemplateSite();
  const saveWs = useSaveTemplateSite();

  const [draft, setDraft] = useState<SiteManifest | null>(null);
  const [saved, setSaved] = useState<SiteManifest | null>(null);
  const [revision, setRevision] = useState("");
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const [conflictRevision, setConflictRevision] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const importInputRef = useRef<HTMLInputElement>(null);
  const initFor = useRef<string>("");
  const params = new URLSearchParams(search);
  const starterParam = params.get("starter");
  const legacyTemplateParam = params.get("template");
  const owner = ownerKey(userKey);
  const slot: DraftSlot = { owner, site: siteId || "new" };
  const importKeyRef = useRef<string>(newImportKey());
  const [storageIssue, setStorageIssue] = useState<null | "too-large" | "blocked" | "invalid">(null);
  const [conflictServer, setConflictServer] = useState<SiteManifest | null>(null);
  const [anonImport, setAnonImport] = useState<SiteManifest | null>(null);
  const [recovery, setRecovery] = useState<{ manifest: SiteManifest; baseRevision?: string } | null>(null);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [orphan, setOrphan] = useState<SiteManifest | null>(null);
  // A draft held in memory when the account changes belongs to the previous owner; never persist it under the new one.
  const renderOwner = useRef(owner);
  const staleDraft = useRef(false);
  if (renderOwner.current !== owner) { renderOwner.current = owner; staleDraft.current = draft !== null; }
  if (draft === null) staleDraft.current = false;
  const prevSiteRef = useRef(siteId);

  const dirty = !!draft && !sameManifest(draft, saved);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  // Reset user-specific state when the account changes.
  const prevUser = useRef(userKey);
  useEffect(() => {
    if (prevUser.current !== userKey) {
      // Flush the previous owner's in-memory draft to their own slot; if storage is blocked keep it in memory for download.
      const old = draftRef.current;
      const oldSlot: DraftSlot = { owner: ownerKey(prevUser.current), site: prevSiteRef.current || "new" };
      if (old && (dirtyRef.current || !prevSiteRef.current)) {
        const res = writeDraft(oldSlot, old, { importKey: importKeyRef.current, baseRevision: revisionRef.current || undefined });
        if (!res.ok) setOrphan(old);
      }
      const oldScope = prevUser.current || "anon";
      qc.removeQueries({ predicate: q => q.queryKey.some(k => !!k && typeof k === "object" && (k as { owner?: string }).owner === oldScope) });
      prevUser.current = userKey;
      initFor.current = "";
      setDraft(null); setSaved(null); setRevision(""); setConflictRevision(null); setSaveError(null);
      setConflictServer(null); setRecovery(null); setAnonImport(null); setPublishedUrl(null); setAi(null);
      importKeyRef.current = newImportKey();
      lastGood.current = { html: "", warnings: [] };
      dirtyRef.current = false;
      if (siteId) { allowNav(); navigate("/template-builder", { replace: true }); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey, siteId, navigate]);
  useEffect(() => { prevSiteRef.current = siteId; });

  // Initialise draft once per (account, workspace). Later refetches never overwrite the draft.
  useEffect(() => {
    const d = doc.data;
    if (!d || !siteId || d.conversationId !== siteId || !userKey || prevUser.current !== userKey) return;
    const key = `${userKey}:${siteId}`;
    if (initFor.current === key) return;
    const m = parseManifest(d.manifestJson);
    if (!m) { setSaveError(t("ws.openFailed")); return; }
    initFor.current = key;
    setDraft(m); setSaved(m); setRevision(d.revision); setConflictRevision(null); setSaveError(null);
    setPublishedUrl(d.publishedUrl || null);
    // Unsaved local edits for this workspace (from a failed save, conflict or reload) are offered, never auto-applied.
    const local = readDraft({ owner: ownerKey(userKey), site: siteId });
    if (local && !sameManifest(local.manifest, m)) setRecovery({ manifest: local.manifest, baseRevision: local.baseRevision });
    else if (local) clearDraft({ owner: ownerKey(userKey), site: siteId });
  }, [doc.data, siteId, userKey]);

  // Local (not yet created) draft: restore from this owner's slot, a starter link, or a legacy preset link.
  const localInit = useRef("");
  const lastSiteForLocal = useRef(siteId);
  const keepMemoryDraft = useRef(false);
  useEffect(() => {
    const cameFromLocal = lastSiteForLocal.current === 0 || keepMemoryDraft.current;
    if (!siteId) keepMemoryDraft.current = false;
    lastSiteForLocal.current = siteId;
    if (siteId) return;
    const key = `${owner}:${starterParam || ""}:${legacyTemplateParam || ""}`;
    if (localInit.current === key) return;
    localInit.current = key;
    const stored = readDraft({ owner, site: "new" });
    // The in-memory local draft is newer than storage (debounced or blocked); never wipe it silently.
    const memory = cameFromLocal && !staleDraft.current ? draftRef.current : null;
    const local = memory ? { manifest: memory, importKey: importKeyRef.current } : stored;
    if (owner !== "anon") {
      const anon = readDraft({ owner: "anon", site: "new" });
      if (anon) setAnonImport(anon.manifest);
    }
    const starter = starterParam && starters.find(x => x.id === starterParam);
    const legacy = !starter && legacyTemplateParam && templates.find(x => x.id === legacyTemplateParam);
    if (starter && !(local && local.manifest.starterId === starter.id)) {
      if (local && !window.confirm(t("tpl.replaceLocalConfirm"))) {
        if (!memory) { setDraft(local.manifest); importKeyRef.current = local.importKey; }
        return;
      }
      importKeyRef.current = newImportKey();
      setDraft(createStarter(starter.id, starter.title));
    } else if (legacy && !local) {
      importKeyRef.current = newImportKey();
      setDraft(createSite(legacy.id, `${legacy.label} site`));
    } else if (local && !memory) {
      setDraft(local.manifest); importKeyRef.current = local.importKey;
    }
  }, [siteId, owner, starterParam, legacyTemplateParam]);

  // Persist drafts locally: always for local drafts, and for unsaved edits of a saved workspace.
  // Writes are debounced; pendingWrite lets sign-in, pagehide and unmount flush the last edits.
  const pendingWrite = useRef<null | (() => void)>(null);
  const flushDraft = useCallback(() => { const w = pendingWrite.current; pendingWrite.current = null; w?.(); }, []);
  useEffect(() => {
    if (!draft || staleDraft.current) return;
    const s0: DraftSlot = { ...slot };
    const write = () => {
      if (siteId && !dirty) { clearDraft(s0); setStorageIssue(null); return; }
      const res = writeDraft(s0, draft, { importKey: importKeyRef.current, baseRevision: revision || undefined });
      setStorageIssue(res.ok ? null : res.reason === "invalid" ? null : res.reason);
    };
    pendingWrite.current = write;
    const timer = window.setTimeout(flushDraft, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, dirty, siteId, owner, revision]);
  useEffect(() => {
    const onHide = () => flushDraft();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => { window.removeEventListener("pagehide", onHide); document.removeEventListener("visibilitychange", onHide); flushDraft(); };
  }, [flushDraft]);

  const allowNav = useUnsavedGuard(dirty || (!siteId && !!draft && !!storageIssue), () => window.confirm(t("tpl.leaveConfirm")));

  // When the workspace in the URL changes (after navigation actually happened), reset per-workspace state.
  // Transitions we started ourselves with a draft to keep (create, import) set preserveNextSite.
  const preserveNextSite = useRef(false);
  const lastSiteForReset = useRef(siteId);
  useEffect(() => {
    if (lastSiteForReset.current === siteId) return;
    lastSiteForReset.current = siteId;
    if (preserveNextSite.current) { preserveNextSite.current = false; return; }
    if (!siteId) return; // local-draft init effect handles /template-builder
    initFor.current = ""; setDraft(null); setSaved(null); setRevision(""); setRecovery(null); setConflictServer(null); setConflictRevision(null); setSaveError(null); setAi(null);
  }, [siteId]);

  useEffect(() => {
    document.title = "Template Builder — Afro AI | Build a website without AI credits";
    const meta = document.querySelector('meta[name="description"]');
    const prev = meta?.getAttribute("content");
    meta?.setAttribute("content", "Edit a ready-made website template by hand, preview it, download it or publish it. No AI requests, no credits used.");
    return () => { if (prev != null) meta?.setAttribute("content", prev); };
  }, []);

  const openSite = (id: number) => {
    if (id === siteId) return;
    // The navigation guard asks (once) and may cancel; state is reset only once the URL really changes.
    flushDraft();
    navigate(`/template-builder?site=${id}`);
  };

  const resources: SiteResources = useMemo(() => ({
    fontDataUrl: catalog.data?.fontDataUrl,
    images: siteId && doc.data?.conversationId === siteId ? doc.data.images : undefined,
    // formAction is optional until the regenerated schema includes it.
    formAction: siteId && doc.data?.conversationId === siteId && draft?.formId && parseManifest(doc.data.manifestJson)?.formId === draft.formId ? doc.data.formAction : undefined,
  }), [draft?.formId, catalog.data?.fontDataUrl, doc.data, siteId]);

  const issues = useMemo(() => (draft ? validateDraft(draft) : []), [draft]);
  const lastGood = useRef<{ html: string; warnings: string[] }>({ html: "", warnings: [] });
  const preview = useMemo(() => {
    if (!draft || issues.length) return lastGood.current;
    try {
      const out = { html: renderSite(draft, resources), warnings: checkSite(draft, resources).warnings };
      lastGood.current = out;
      return out;
    } catch { return lastGood.current; }
  }, [draft, resources, issues.length]);

  const update = (patch: Partial<SiteManifest>) => setDraft(d => (d ? { ...d, ...patch } : d));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const importingAnon = useRef(false);

  // ---- optional AI suggestion on the same saved workspace ----
  const [aiInstruction, setAiInstruction] = useState("");
  const [ai, setAi] = useState<null | { state: "asking" } | { state: "review"; manifest: SiteManifest; changes: FieldChange[] } | { state: "error"; message: string }>(null);
  const askAi = async () => {
    if (!draft || !siteId || dirty || !revision || ai?.state === "asking") return;
    const instruction = aiInstruction.trim();
    if (instruction.length < 3) return;
    const draftAtRequest = draft; const revisionAtRequest = revision;
    setAi({ state: "asking" });
    try {
      // Single request, no automatic retries. The server returns a proposal only; nothing is saved.
      const res = await proposeTemplateEdit(siteId, { instruction: instruction.slice(0, 2000), expectedRevision: revisionAtRequest });
      const check = checkSuggestion({ response: res, siteId, revisionAtRequest, currentRevision: revisionRef.current, draftAtRequest, currentDraft: draftRef.current });
      setAi(check.ok ? { state: "review", manifest: check.manifest, changes: check.changes } : { state: "error", message: check.reason });
    } catch (err) {
      setAi({ state: "error", message: isConflict(err) ? t("tpl.ai.stale") : errorMessage(err) });
    }
  };
  const applyAi = () => {
    if (ai?.state !== "review") return;
    if (!draftRef.current || !sameManifest(draftRef.current, saved) ) { setAi({ state: "error", message: t("tpl.ai.draftChanged") }); return; }
    setDraft(ai.manifest); setAi(null); setAiInstruction("");
    toast({ title: t("tpl.ai.applied"), description: t("tpl.ai.appliedDesc") });
  };

  const applySaved = (res: TemplateSiteDocument, sent: SiteManifest) => {
    qc.setQueryData(docKey(res.conversationId), res);
    qc.invalidateQueries({ queryKey: listKey });
    setRevision(res.revision);
    const confirmed = parseManifest(res.manifestJson) ?? sent;
    setSaved(confirmed);
    if (draftRef.current && sameManifest(draftRef.current, confirmed)) clearDraft({ owner, site: res.conversationId });
    if (res.publishedUrl !== undefined) setPublishedUrl(res.publishedUrl || null);
    setConflictRevision(null); setConflictServer(null); setSaveError(null);
    setLastSavedAt(new Date().toLocaleTimeString());
  };

  const save = async (expected = revision) => {
    if (!draft || !siteId) return;
    if (issues.length) { setSaveError(t("tpl.fixFields")); return; }
    const sent = draft;
    setBusy("save"); setSaveError(null);
    try {
      const res = await saveWs.mutateAsync({ conversationId: siteId, data: { manifestJson: JSON.stringify(sent), expectedRevision: expected } });
      applySaved(res, sent);
      toast({ title: "Saved", description: "Your website changes are safely saved." });
    } catch (err) {
      if (isConflict(err)) {
        try {
          const latest = await getTemplateSite(siteId);
          setConflictRevision(latest.revision);
          setConflictServer(parseManifest(latest.manifestJson));
        } catch { setConflictRevision(""); setConflictServer(null); }
        setSaveError(t("tpl.conflict"));
      } else setSaveError(errorMessage(err));
    } finally { setBusy(null); }
  };

  const loadLatest = async () => {
    if (!window.confirm("Replace your draft with the latest saved version?")) return;
    const latest = await qc.fetchQuery({ queryKey: docKey(siteId), queryFn: () => getTemplateSite(siteId) });
    const m = parseManifest(latest.manifestJson);
    if (m) { setDraft(m); setSaved(m); setRevision(latest.revision); setConflictRevision(null); setConflictServer(null); setSaveError(null); clearDraft(slot); }
  };

  const createWorkspace = async () => {
    if (!draft) return;
    if (issues.length) { setSaveError(t("tpl.fixFields")); return; }
    setBusy("create"); setSaveError(null);
    const sent = draft;
    const fromSlot: DraftSlot = { owner: importingAnon.current ? "anon" : owner, site: "new" };
    // Persist first so a failed/duplicated request can be retried with the same importKey.
    writeDraft({ owner, site: "new" }, sent, { importKey: importKeyRef.current });
    try {
      // Entire draft in one request; the stable importKey makes retries idempotent server-side.
      const final = await createWs.mutateAsync({ data: {
        name: sent.name, template: sent.template, starterId: sent.starterId,
        manifestJson: JSON.stringify(sent), importKey: importKeyRef.current,
      } });
      clearDraft({ owner, site: "new" }); clearDraft(fromSlot);
      importingAnon.current = false;
      importKeyRef.current = newImportKey();
      qc.setQueryData(docKey(final.conversationId), final);
      qc.invalidateQueries({ queryKey: listKey });
      initFor.current = `${userKey}:${final.conversationId}`;
      setRevision(final.revision); setSaved(parseManifest(final.manifestJson) ?? sent);
      setLastSavedAt(new Date().toLocaleTimeString());
      preserveNextSite.current = true;
      allowNav();
      navigate(`/template-builder?site=${final.conversationId}`);
      toast({ title: t("tpl.created"), description: t("tpl.createdDesc") });
    } catch (err) { setSaveError(`${errorMessage(err)} ${t("tpl.createFailed")}`); } finally { setBusy(null); }
  };

  // ---- images ----
  const addAssetToDraft = (a: ProjectAsset) => setDraft(d => {
    if (!d || d.images.some(i => i.id === a.id) || d.images.length >= MAX_IMAGES) return d;
    return { ...d, images: [...d.images, { id: a.id, alt: (a.alt || "Gallery photo").slice(0, 300) }], sections: d.sections.includes("gallery") ? d.sections : [...d.sections, "gallery"] };
  });
  const postAsset = async (body: Record<string, string>) => {
    if (!siteId || !draft) return;
    if (draft.images.length >= MAX_IMAGES) { toast({ title: "Gallery full", description: `Up to ${MAX_IMAGES} images.`, variant: "destructive" }); return; }
    setBusy("image");
    try {
      const r = await fetch(`/api/conversations/${siteId}/website-assets`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, section: "gallery" }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error || data?.message || `Image request failed (${r.status}).`);
      const assets: ProjectAsset[] = data.asset ? [data.asset] : Array.isArray(data.assets) ? data.assets : [];
      if (!assets.length) throw new Error(data?.message || "No image was returned.");
      await qc.refetchQueries({ queryKey: docKey(siteId) });
      addAssetToDraft(assets[0]);
      toast({ title: "Image added", description: "Saved to this project. Save the workspace to keep it in the gallery." });
    } catch (err) { toast({ title: "Image not added", description: errorMessage(err), variant: "destructive" }); }
    finally { setBusy(null); }
  };
  const onUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || "");
      postAsset({ base64: s.slice(s.indexOf(",") + 1), alt: file.name.replace(/\.[^.]+$/, "").slice(0, 300) || "Uploaded photo" });
    };
    reader.readAsDataURL(file);
  };
  const [photoQuery, setPhotoQuery] = useState("");

  // ---- export ----
  const downloadHtml = () => {
    if (!draft || issues.length) return;
    const blob = new Blob([renderSite(draft, resources)], { type: "text/html" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${slugify(draft.name) || "site"}.html`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const downloadZip = async () => {
    if (!siteId) return;
    setBusy("zip");
    try {
      const r = await fetch(getExportTemplateSiteUrl(siteId), { credentials: "include" });
      if (!r.ok) throw new Error(`Export failed (${r.status}).`);
      const blob = await r.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `${slugify(draft?.name || "site") || "site"}.zip`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (err) { toast({ title: "Export failed", description: errorMessage(err), variant: "destructive" }); }
    finally { setBusy(null); }
  };

  // ---- publish ----
  const [pubOpen, setPubOpen] = useState(false);
  const [subdomain, setSubdomain] = useState("");
  const [pubState, setPubState] = useState<{ status: "idle" | "running" | "done" | "error"; detail?: string; url?: string }>({ status: "idle" });
  const publish = async () => {
    const d = doc.data;
    if (!d || dirty || !draft || !revision) return;
    setPubState({ status: "running", detail: "Starting" });
    try {
      const r = await fetch("/api/publish", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subdomain, title: draft.name, htmlContent: d.html, conversationId: siteId, expectedRevision: revision }) });
      if (r.status === 409) throw new Error(t("tpl.publishStale"));
      if (!r.ok && !(r.headers.get("content-type") || "").includes("event-stream")) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j?.error || j?.message || `Publishing failed (${r.status}).`);
      }
      const reader = r.body?.getReader();
      if (!reader) throw new Error("No response from the publisher.");
      const dec = new TextDecoder(); let buf = ""; let outcome: { url?: string; error?: string } = {};
      for (;;) {
        const { done, value } = await reader.read();
        buf += done ? "\n" : dec.decode(value, { stream: true });
        const { events, rest } = parseSseChunk(buf); buf = rest;
        for (const ev of events) {
          if (ev.type === "step") setPubState({ status: "running", detail: ev.detail || ev.step });
          if (ev.type === "result") outcome = { url: ev.url };
          if (ev.type === "error") outcome = { error: ev.message };
        }
        if (done) break;
      }
      if (outcome.url) { setPubState({ status: "done", url: outcome.url }); setPublishedUrl(outcome.url); qc.invalidateQueries({ queryKey: docKey(siteId) }); }
      else setPubState({ status: "error", detail: outcome.error || "The publisher finished without confirming a live address." });
    } catch (err) { setPubState({ status: "error", detail: errorMessage(err) }); }
  };

  const restore = (json: string, rev: string) => {
    const m = parseManifest(json);
    if (!m) { toast({ title: "Revision unreadable", variant: "destructive" }); return; }
    setDraft(m);
    toast({ title: "Revision loaded into draft", description: `From ${rev.slice(0, 10)}. Save to keep it as a new revision.` });
  };

  const status = deriveStatus({
    siteId, dirty, saving: busy === "save" || busy === "create", failed: !!saveError && conflictRevision === null,
    conflict: conflictRevision !== null, publishing: pubState.status === "running",
    publishedConfirmed: !!publishedUrl, revision,
  });
  const conflictChanges = conflictServer && draft ? diffManifest(conflictServer, draft) : [];
  const downloadDraft = () => draft && downloadManifest(draft, `${slugify(draft.name) || "site"}-draft.json`);
  // Import a downloaded draft file as a LOCAL draft only. Bounded, schema-validated; carries no project ids.
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > DRAFT_MAX_BYTES) { toast({ title: t("tpl.importTooLarge"), variant: "destructive" }); return; }
    const m = parseDraftFile(await file.text());
    if (!m) { toast({ title: t("tpl.importInvalid"), variant: "destructive" }); return; }
    if (draft && (dirty || !siteId) && !window.confirm(t("tpl.replaceLocalConfirm"))) return;
    if (siteId && dirty && !window.confirm(t("tpl.leaveConfirm"))) return;
    importKeyRef.current = newImportKey();
    importingAnon.current = false;
    initFor.current = ""; setSaved(null); setRevision(""); setRecovery(null); setConflictServer(null); setConflictRevision(null); setAi(null);
    dirtyRef.current = false;
    setDraft(m);
    if (siteId) { keepMemoryDraft.current = true; preserveNextSite.current = true; allowNav(); navigate("/template-builder"); }
    toast({ title: t("tpl.importDone"), description: t("tpl.importDoneDesc") });
  };
  const importAnon = () => {
    if (!anonImport) return;
    if (draft && !sameManifest(draft, anonImport) && !window.confirm(t("tpl.anonReplaceConfirm"))) return;
    importingAnon.current = true;
    const local = readDraft({ owner: "anon", site: "new" });
    importKeyRef.current = local?.importKey || newImportKey();
    setDraft(anonImport); setAnonImport(null);
    if (siteId) { keepMemoryDraft.current = true; preserveNextSite.current = true; allowNav(); navigate("/template-builder"); }
  };
  const hasStoredLocal = useMemo(() => !siteId && !!readDraft({ owner, site: "new" }), [siteId, owner, draft]);
  const showLibrary = !siteId && !draft && !starterParam && !legacyTemplateParam && !hasStoredLocal && !anonImport && !orphan;
  const helper = !draft ? "Pick a starting design, then change the words, colours and photos."
    : status === "conflict" ? "This project changed somewhere else. Choose which version to keep below."
    : status === "failed" ? "Your last save did not go through. Your edits are still here; try again."
    : !user ? "Edit freely. Sign in when you want to save, add photos or publish."
    : !siteId ? "This is a draft on this device. Save it as a project to keep it safe."
    : dirty ? "You have changes that are not saved yet."
    : publishedUrl ? "Saved. Publish again to update your live site."
    : "Saved. Publish when you are ready to share it.";
  const loadingDoc = !!siteId && !!user && doc.isLoading;
  const docError = !!siteId && !!user && doc.isError;

  if (showLibrary) return <TemplateLibrary embedded onImportDraft={file => { void importFile(file); }} />;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-background">
      {/* Top bar: project name, truthful status, primary actions; technical exports live in More options. */}
      <div className="border-b px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-2 bg-card/60">
        <div className="min-w-0 flex-1 basis-full sm:basis-auto">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground" data-testid="text-builder-heading">Website editor</p>
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-lg font-bold leading-tight truncate" data-testid="text-project-name">{draft?.name?.trim() || "Untitled website"}</h1>
            {draft && (
              <span data-testid="status-save" role="status" aria-live="polite" data-status={status}
                className={`shrink-0 inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full border transition-colors ${status === "failed" || status === "conflict" ? "border-destructive/50 text-destructive bg-destructive/5" : dirty || status === "local" ? "border-primary/60 text-foreground bg-primary/10" : "text-muted-foreground"}`}>
                <span aria-hidden className={`w-1.5 h-1.5 rounded-full ${status === "saving" || status === "publishing" ? "bg-primary motion-safe:animate-pulse" : status === "failed" || status === "conflict" ? "bg-destructive" : dirty || status === "local" ? "bg-primary" : "bg-muted-foreground/60"}`} />
                {status === "saved" && lastSavedAt ? t("tpl.status.savedAt", { time: lastSavedAt }) : t(STATUS_KEY[status])}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5" data-testid="text-no-ai">{helper}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {draft && user && siteId > 0 && (
            <Button size="sm" onClick={() => save()} disabled={(!dirty && !!revision) || busy === "save"} data-testid="button-save">
              {busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save
            </Button>
          )}
          {draft && user && !siteId && (
            <Button size="sm" onClick={createWorkspace} disabled={busy === "create" || issues.length > 0} data-testid="button-create-workspace">
              {busy === "create" ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />} {importingAnon.current ? t("tpl.importNew") : t("tpl.saveNew")}
            </Button>
          )}
          {draft && !user && (
            <Button size="sm" asChild data-testid="link-signin-save"><Link href="/login" onClick={() => { flushDraft(); allowNav(); try { sessionStorage.setItem("after_login_redirect", "/template-builder"); } catch { /* ignore */ } }}>Sign in to save</Link></Button>
          )}
          {draft && siteId > 0 && (
            <Button size="sm" variant="secondary" onClick={() => { setSubdomain(s => s || publishedUrl?.match(/^https?:\/\/([a-z0-9-]+)\.afroaigroup\.com(?:\/|$)/i)?.[1] || slugify(draft.name)); setPubState({ status: "idle" }); setPubOpen(true); }} data-testid="button-open-publish">
              <Globe className="w-4 h-4" /> {publishedUrl ? t("tpl.updateLive") : t("tpl.publish")}
            </Button>
          )}
          {publishedUrl && !dirty && (
            <a href={publishedUrl} target="_blank" rel="noreferrer" className="text-xs underline max-w-[14rem] truncate" data-testid="link-published-url">{publishedUrl.replace(/^https?:\/\//, "")}</a>
          )}
          <input ref={importInputRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden
            onChange={e => { void importFile(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-import-draft" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" aria-label="More options" data-testid="button-more-options"><MoreHorizontal className="w-4 h-4" /><span className="hidden sm:inline">More</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">Download a copy</DropdownMenuLabel>
              {draft && (
                <DropdownMenuItem disabled={issues.length > 0} onSelect={downloadHtml} data-testid="button-download-html">
                  <FileCode2 className="w-4 h-4" /><span className="flex-1">Web page (HTML)</span>
                </DropdownMenuItem>
              )}
              {draft && siteId > 0 && (
                <DropdownMenuItem disabled={busy === "zip" || dirty || !revision} onSelect={() => { void downloadZip(); }} data-testid="button-download-zip">
                  <FileArchive className="w-4 h-4" /><span className="flex-1">Full site (ZIP)</span>
                  {dirty && <span className="text-[10px] text-muted-foreground">{t("tpl.zipNeedsSave")}</span>}
                </DropdownMenuItem>
              )}
              {draft && (dirty || !siteId) && (
                <DropdownMenuItem onSelect={downloadDraft} data-testid="button-download-draft-toolbar">
                  <FileJson className="w-4 h-4" /><span className="flex-1">{t("tpl.downloadDraft")}</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => importInputRef.current?.click()} data-testid="label-import-draft">
                <FolderOpen className="w-4 h-4" /><span className="flex-1">{t("tpl.importDraft")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate("/templates")} data-testid="menu-browse-templates">
                <LayoutTemplate className="w-4 h-4" /><span className="flex-1">{t("tpl.browseLibrary")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Mobile: switch between editing and the live preview instead of stacking them. */}
      {draft && (
        <div className="lg:hidden px-4 pt-3">
          <div role="tablist" aria-label="Editor view" className="grid grid-cols-2 rounded-lg border bg-muted/40 p-1">
            {(["edit", "preview"] as const).map(v => (
              <button key={v} type="button" role="tab" aria-selected={pane === v} aria-controls={`pane-${v}`} onClick={() => setPane(v)} data-testid={`button-pane-${v}`}
                onKeyDown={e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const next = pane === "edit" ? "preview" : "edit"; setPane(next); (e.currentTarget.parentElement?.querySelector(`[data-testid="button-pane-${next}"]`) as HTMLElement | null)?.focus(); } }}
                tabIndex={pane === v ? 0 : -1}
                className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${pane === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}>
                {v === "edit" ? <PencilLine className="w-4 h-4" /> : <Eye className="w-4 h-4" />} {v === "edit" ? "Edit" : "Preview"}
              </button>
            ))}
          </div>
        </div>
      )}

      {storageIssue && draft && (
        <div role="alert" className="mx-4 mt-3 rounded-md border border-primary/50 bg-primary/10 px-3 py-2 text-sm flex flex-wrap items-center gap-2" data-testid="alert-storage">
          <AlertTriangle className="w-4 h-4 text-primary" />
          <span className="flex-1">{storageIssue === "too-large" ? t("tpl.storageTooLarge") : t("tpl.storageBlocked")} {t("tpl.downloadBeforeLeave")}</span>
          <Button size="sm" variant="outline" onClick={downloadDraft} data-testid="button-download-draft"><Download className="w-4 h-4" /> {t("tpl.downloadDraft")}</Button>
        </div>
      )}
      {orphan && (
        <div role="alert" className="mx-4 mt-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm flex flex-wrap items-center gap-2" data-testid="alert-orphan-draft">
          <AlertTriangle className="w-4 h-4 text-destructive" />
          <span className="flex-1">{t("tpl.orphanFound")}</span>
          <Button size="sm" variant="outline" onClick={() => downloadManifest(orphan, "previous-session-draft.json")} data-testid="button-download-orphan"><Download className="w-4 h-4" /> {t("tpl.download")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setOrphan(null)} data-testid="button-discard-orphan">{t("tpl.discard")}</Button>
        </div>
      )}
      {anonImport && user && (
        <div className="mx-4 mt-3 rounded-md border border-primary/50 bg-primary/5 px-3 py-2 text-sm flex flex-wrap items-center gap-2" data-testid="alert-anon-import">
          <CloudUpload className="w-4 h-4 text-primary" />
          <span className="flex-1">{t("tpl.anonFound", { name: anonImport.name })}</span>
          <Button size="sm" onClick={importAnon} data-testid="button-import-anon">{t("tpl.anonImport")}</Button>
          <Button size="sm" variant="ghost" onClick={() => downloadManifest(anonImport, `${slugify(anonImport.name) || "site"}-draft.json`)} data-testid="button-download-anon">{t("tpl.download")}</Button>
          <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(t("tpl.anonDiscardConfirm"))) { clearDraft({ owner: "anon", site: "new" }); setAnonImport(null); } }} data-testid="button-discard-anon">{t("tpl.discard")}</Button>
        </div>
      )}
      {recovery && siteId > 0 && (
        <div className="mx-4 mt-3 rounded-md border border-primary/50 bg-primary/5 px-3 py-2 text-sm flex flex-wrap items-center gap-2" data-testid="alert-recovery">
          <History className="w-4 h-4 text-primary" />
          <span className="flex-1">{recovery.baseRevision && recovery.baseRevision !== revision ? t("tpl.recoveryOlder") : t("tpl.recoveryFound")}</span>
          <Button size="sm" onClick={() => { setDraft(recovery.manifest); setRecovery(null); }} data-testid="button-restore-recovery">{t("tpl.recoveryLoad")}</Button>
          <Button size="sm" variant="ghost" onClick={() => downloadManifest(recovery.manifest, "recovered-draft.json")} data-testid="button-download-recovery">{t("tpl.download")}</Button>
          <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(t("tpl.recoveryDiscardConfirm"))) { clearDraft(slot); setRecovery(null); } }} data-testid="button-discard-recovery">{t("tpl.discard")}</Button>
        </div>
      )}
      {(saveError || conflictRevision !== null) && (
        <div className="mx-4 mt-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm flex flex-wrap items-center gap-2" data-testid="alert-save-error">
          <AlertTriangle className="w-4 h-4 text-destructive" /> <span className="flex-1">{saveError}</span>
          {conflictRevision !== null && (
            <>
              <Button size="sm" variant="outline" onClick={loadLatest} data-testid="button-load-latest">{t("tpl.loadSaved")}</Button>
              {conflictRevision && <Button size="sm" onClick={() => save(conflictRevision)} data-testid="button-overwrite">{t("tpl.overwrite")}</Button>}
            </>
          )}
          {conflictRevision === null && siteId > 0 && <Button size="sm" variant="outline" onClick={() => save()} data-testid="button-retry-save">{t("tpl.retry")}</Button>}
          {conflictRevision === null && !siteId && user && <Button size="sm" variant="outline" onClick={createWorkspace} disabled={busy === "create"} data-testid="button-retry-create">{t("tpl.retry")}</Button>}
          {conflictRevision !== null && <Button size="sm" variant="ghost" onClick={downloadDraft} data-testid="button-download-conflict-draft">{t("tpl.downloadMine")}</Button>}
          {conflictChanges.length > 0 && (
            <details className="w-full text-xs" data-testid="details-conflict">
              <summary className="cursor-pointer">{t("tpl.compare", { n: conflictChanges.length })}</summary>
              <ul className="mt-1 space-y-1">
                {conflictChanges.map(c => <li key={c.key}><b>{c.label}</b>: saved "{c.before}" / yours "{c.after}"</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 grid lg:grid-cols-[400px_1fr]">
        {/* Editor column */}
        <aside id="pane-edit" className={`border-r min-h-0 overflow-y-auto ${draft && pane === "preview" ? "hidden lg:block" : ""}`}>
          {/* Workspaces */}
          <section className="p-4 border-b space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Your design</h2>
              {draft && <span className="text-[11px] text-muted-foreground truncate">{draft.starterId ? starters.find(x => x.id === draft.starterId)?.title : templates.find(x => x.id === draft.template)?.label}</span>}
            </div>
            {draft?.starterId && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">Connected services and setup</summary>
                <p className="mt-2" data-testid="text-starter-integration">{t("tpl.notIncluded", { text: starters.find(x => x.id === draft.starterId)?.integration ?? "" })}</p>
              </details>
            )}
            {user ? (
              <details className="space-y-1.5">
                <summary className="cursor-pointer text-xs font-medium">Your saved projects</summary>
                {list.isLoading ? <Skeleton className="h-8 w-full" /> : list.isError ? (
                  <button className="text-xs underline" onClick={() => list.refetch()} data-testid="button-retry-list">Could not load. Retry</button>
                ) : list.data?.length ? list.data.map(w => (
                  <button key={w.conversationId} onClick={() => openSite(w.conversationId)} data-testid={`button-open-site-${w.conversationId}`}
                    className={`w-full text-left text-sm px-2.5 py-1.5 rounded border ${w.conversationId === siteId ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted"}`}>
                    {w.name}
                  </button>
                )) : <p className="text-xs text-muted-foreground">No saved workspaces yet. Pick a template, then Save as new project.</p>}
              </details>
            ) : null}
          </section>

          {loadingDoc && <div className="p-4 space-y-3"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>}
          {docError && (
            <div className="p-4 text-sm space-y-2" data-testid="error-load-site">
              <p>This workspace could not be loaded. {errorMessage(doc.error)}</p>
              <Button size="sm" variant="outline" onClick={() => doc.refetch()}>Retry</Button>
            </div>
          )}

          {draft && !loadingDoc && (
            <Tabs defaultValue="content" className="p-4">
              <details className="mb-4 rounded-md border p-3 text-sm" data-testid="details-quick-edits">
                <summary className="cursor-pointer font-medium">Quick text shortcuts</summary>
                <div className="mt-3"><TemplateCommandBar manifest={draft} onChange={setDraft} /></div>
              </details>
              {user && siteId > 0 && (
                <details className="mb-4 rounded-md border p-3 text-sm" data-testid="panel-ai-suggest">
                  <summary className="cursor-pointer flex items-center gap-1.5 font-medium"><Wand2 className="w-4 h-4 text-primary" /> {t("tpl.ai.title")} <span className="text-xs text-muted-foreground font-normal">{t("tpl.ai.credits")}</span></summary>
                  <div className="mt-2 space-y-2">
                    <Label htmlFor="ai-instruction" className="text-xs text-muted-foreground">{t("tpl.ai.help")}</Label>
                    <Textarea id="ai-instruction" rows={2} maxLength={2000} value={aiInstruction} onChange={e => setAiInstruction(e.target.value)} disabled={ai?.state === "asking"} data-testid="input-ai-instruction" />
                    {dirty && <p className="text-xs text-muted-foreground">{t("tpl.ai.saveFirst")}</p>}
                    <Button size="sm" onClick={askAi} disabled={dirty || !revision || aiInstruction.trim().length < 3 || ai?.state === "asking"} data-testid="button-ai-suggest">
                      {ai?.state === "asking" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />} {t("tpl.ai.suggest")}
                    </Button>
                    {ai?.state === "error" && <p role="alert" className="text-xs text-destructive" data-testid="text-ai-error">{ai.message}</p>}
                    {ai?.state === "review" && (
                      <div className="space-y-2 rounded border bg-muted/40 p-2" data-testid="panel-ai-review">
                        <p className="text-xs font-semibold">{t("tpl.ai.count", { n: ai.changes.length })}</p>
                        <ul className="space-y-1.5 text-xs max-h-56 overflow-y-auto">
                          {ai.changes.map(c => (
                            <li key={c.key} className="break-words"><b>{c.label}</b><br /><span className="text-muted-foreground line-through">{c.before}</span><br /><span>{c.after}</span></li>
                          ))}
                        </ul>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={applyAi} data-testid="button-ai-apply"><Check className="w-4 h-4" /> {t("tpl.ai.apply")}</Button>
                          <Button size="sm" variant="ghost" onClick={() => setAi(null)} data-testid="button-ai-reject"><X className="w-4 h-4" /> {t("tpl.ai.reject")}</Button>
                        </div>
                      </div>
                    )}
                  </div>
                </details>
              )}
              <TabsList className="grid grid-cols-4 w-full">
                <TabsTrigger value="content" data-testid="tab-content">Content</TabsTrigger>
                <TabsTrigger value="style" data-testid="tab-style">Style</TabsTrigger>
                <TabsTrigger value="media" data-testid="tab-media">Media</TabsTrigger>
                <TabsTrigger value="more" data-testid="tab-more">More</TabsTrigger>
              </TabsList>

              {issues.length > 0 && (
                <ul className="mt-3 text-xs text-destructive space-y-0.5" data-testid="list-validation">
                  {issues.slice(0, 6).map(i => <li key={i}>{i}</li>)}
                </ul>
              )}

              <TabsContent value="content" className="space-y-4 mt-4">
                <Field label="Brand name"><Input value={draft.name} maxLength={80} onChange={e => update({ name: e.target.value })} data-testid="input-name" /></Field>
                <Field label="Headline"><Input value={draft.headline} maxLength={120} onChange={e => update({ headline: e.target.value })} data-testid="input-headline" /></Field>
                <Field label="Subtitle"><Textarea value={draft.subtitle} maxLength={400} rows={3} onChange={e => update({ subtitle: e.target.value })} data-testid="input-subtitle" /></Field>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Features ({draft.features.length}/8)</Label>
                    <Button size="sm" variant="ghost" disabled={draft.features.length >= 8} onClick={() => update({ features: [...draft.features, { title: "New feature", text: "Describe it." }] })} data-testid="button-add-feature"><Plus className="w-4 h-4" /></Button>
                  </div>
                  {draft.features.map((f, i) => (
                    <div key={i} className="rounded-md border p-2 space-y-1.5">
                      <div className="flex gap-1">
                        <Input value={f.title} maxLength={80} onChange={e => update({ features: draft.features.map((x, j) => j === i ? { ...x, title: e.target.value } : x) })} data-testid={`input-feature-title-${i}`} />
                        <Button size="icon" variant="ghost" disabled={draft.features.length <= 1} onClick={() => update({ features: draft.features.filter((_, j) => j !== i) })} data-testid={`button-remove-feature-${i}`}><Trash2 className="w-4 h-4" /></Button>
                      </div>
                      <Textarea rows={2} value={f.text} maxLength={500} onChange={e => update({ features: draft.features.map((x, j) => j === i ? { ...x, text: e.target.value } : x) })} data-testid={`input-feature-text-${i}`} />
                    </div>
                  ))}
                </div>
                <Field label="Contact email" hint="Leave blank only if you connect a form.">
                  <Input type="email" value={draft.contactEmail} maxLength={254} onChange={e => update({ contactEmail: e.target.value.trim() })} data-testid="input-contact-email" />
                </Field>
                <TemplatePlusCode value={draft.plusCode || ""} onChange={plusCode => update({ plusCode })} />
                <Field label="Footer text"><Input value={draft.footerText} maxLength={300} onChange={e => update({ footerText: e.target.value })} data-testid="input-footer-text" /></Field>
              </TabsContent>

              <TabsContent value="style" className="space-y-4 mt-4">
                <TemplateDesignControls manifest={draft} onChange={update} />
                <Field label="Sections" hint="Toggle and reorder. Hero, features, gallery, blog and contact.">
                  <div className="space-y-1">
                    {[...draft.sections, ...sectionTypes.filter(s => !draft.sections.includes(s))].map(s => {
                      const on = draft.sections.includes(s); const idx = draft.sections.indexOf(s);
                      return (
                        <div key={s} className="flex items-center gap-2 rounded border px-2 py-1.5">
                          <Switch checked={on} disabled={on && draft.sections.length <= 1} onCheckedChange={v => update({ sections: v ? [...draft.sections, s] : draft.sections.filter(x => x !== s) })} data-testid={`switch-section-${s}`} />
                          <span className={`flex-1 text-sm capitalize ${on ? "" : "text-muted-foreground"}`}>{s}</span>
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={!on || idx === 0} onClick={() => update({ sections: moveItem(draft.sections, idx, -1) })} data-testid={`button-section-up-${s}`}><ArrowUp className="w-3.5 h-3.5" /></Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={!on || idx === draft.sections.length - 1} onClick={() => update({ sections: moveItem(draft.sections, idx, 1) })} data-testid={`button-section-down-${s}`}><ArrowDown className="w-3.5 h-3.5" /></Button>
                        </div>
                      );
                    })}
                  </div>
                </Field>
                <Field label="Header"><Segmented value={draft.header} options={["minimal", "centered", "action"] as const} onChange={v => update({ header: v })} testid="button-header" /></Field>
                <Field label="Font" hint={draft.font === "inter" && catalog.isError ? "Font file unavailable; system fonts will be used." : undefined}>
                  <Segmented value={draft.font} options={["system", "serif", "inter"] as const} onChange={v => update({ font: v })} testid="button-font" />
                </Field>
                <Field label="Palette">
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(palettes) as SiteManifest["palette"][]).map(p => (
                      <button key={p} type="button" onClick={() => update({ palette: p })} data-testid={`button-palette-${p}`} title={p}
                        className={`rounded-md border-2 p-0.5 ${draft.palette === p ? "border-primary" : "border-transparent"}`}>
                        <span className="flex w-14 h-8 rounded overflow-hidden">
                          <span className="flex-1" style={{ background: palettes[p].background }} />
                          <span className="flex-1" style={{ background: palettes[p].surface }} />
                          <span className="flex-1" style={{ background: palettes[p].accent }} />
                        </span>
                        <span className="block text-[10px] capitalize text-center">{p}</span>
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Accent colour">
                  <div className="flex items-center gap-2">
                    <input type="color" value={draft.accent || palettes[draft.palette].accent} onChange={e => update({ accent: e.target.value })} className="h-9 w-12 rounded border bg-transparent" data-testid="input-accent" />
                    <span className="font-mono text-xs">{draft.accent || "palette default"}</span>
                    {draft.accent && <Button size="sm" variant="ghost" onClick={() => update({ accent: undefined })} data-testid="button-reset-accent">Reset</Button>}
                  </div>
                </Field>
              </TabsContent>

              <TabsContent value="media" className="space-y-4 mt-4">
                <p className="text-xs text-muted-foreground">Gallery images ({draft.images.length}/{MAX_IMAGES}). Built-in artwork below is original vector illustration, not photography.</p>
                <div className="grid grid-cols-3 gap-2">
                  {stockIllustrations.map(il => {
                    const added = draft.images.some(i => i.id === il.id);
                    return (
                      <button key={il.id} type="button" disabled={added || draft.images.length >= MAX_IMAGES} data-testid={`button-illustration-${il.id}`}
                        onClick={() => addAssetToDraft({ id: il.id, alt: `${il.label} illustration` })}
                        className="rounded-md border overflow-hidden text-left disabled:opacity-50">
                        <img src={illustrationData(il.id)} alt={`${il.label} illustration`} className="w-full aspect-[8/5] object-cover" />
                        <span className="block text-[10px] px-1.5 py-1">{il.label} {added && <Check className="inline w-3 h-3" />}</span>
                      </button>
                    );
                  })}
                </div>
                {siteId > 0 ? (
                  <div className="space-y-2 rounded-md border p-3">
                    <Label className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Your photos</Label>
                    <label className="flex items-center gap-2 text-sm cursor-pointer">
                      <ImagePlus className="w-4 h-4" /> Upload a photo you own
                      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy === "image"} onChange={e => { onUpload(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-upload-photo" />
                    </label>
                    <div className="flex gap-1">
                      <Input placeholder="Search licensed photos" value={photoQuery} maxLength={120} onChange={e => setPhotoQuery(e.target.value)} data-testid="input-photo-query" />
                      <Button size="icon" variant="outline" disabled={photoQuery.trim().length < 2 || busy === "image"} onClick={() => postAsset({ query: photoQuery.trim() })} data-testid="button-photo-search">
                        {busy === "image" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">Photos are stored in this project. No image generation is used.</p>
                  </div>
                ) : <p className="text-xs text-muted-foreground">Save as a project to add your own photos.</p>}
                {draft.images.map((im, i) => (
                  <div key={im.id} className="flex items-center gap-2">
                    <span className="text-[10px] font-mono w-20 truncate" title={im.id}>{im.id}</span>
                    <Input value={im.alt} maxLength={300} onChange={e => update({ images: draft.images.map((x, j) => j === i ? { ...x, alt: e.target.value } : x) })} data-testid={`input-image-alt-${i}`} />
                    <Button size="icon" variant="ghost" onClick={() => update({ images: draft.images.filter((_, j) => j !== i) })} data-testid={`button-remove-image-${i}`}><Trash2 className="w-4 h-4" /></Button>
                  </div>
                ))}
              </TabsContent>

              <TabsContent value="more" className="space-y-4 mt-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Blog articles ({draft.posts.length}/8)</Label>
                    <Button size="sm" variant="ghost" disabled={draft.posts.length >= 8}
                      onClick={() => update({ posts: [...draft.posts, { id: newPostId(draft.posts), title: "New article", summary: "A short summary.", body: "Write your article here." }], sections: draft.sections.includes("blog") ? draft.sections : [...draft.sections, "blog"] })}
                      data-testid="button-add-post"><Plus className="w-4 h-4" /></Button>
                  </div>
                  {draft.posts.map((p, i) => {
                    const set = (patch: Partial<typeof p>) => update({ posts: draft.posts.map((x, j) => j === i ? { ...x, ...patch } : x) });
                    return (
                      <div key={p.id} className="rounded-md border p-2 space-y-1.5">
                        <div className="flex gap-1">
                          <Input value={p.title} maxLength={120} onChange={e => set({ title: e.target.value })} data-testid={`input-post-title-${i}`} />
                          <Button size="icon" variant="ghost" onClick={() => update({ posts: draft.posts.filter((_, j) => j !== i) })} data-testid={`button-remove-post-${i}`}><Trash2 className="w-4 h-4" /></Button>
                        </div>
                        <Input value={p.summary} maxLength={300} onChange={e => set({ summary: e.target.value })} data-testid={`input-post-summary-${i}`} />
                        <Textarea rows={4} value={p.body} maxLength={12000} onChange={e => set({ body: e.target.value })} data-testid={`input-post-body-${i}`} />
                      </div>
                    );
                  })}
                </div>
                <Field label="Contact form (optional)" hint="Enquiries from your site arrive in Forms. Only your active forms are listed.">
                  <TemplateFormSelect userKey={userKey} value={draft.formId} onChange={id => update({ formId: id })} />
                </Field>
                {user && <Link href="/forms" className="text-xs underline" data-testid="link-forms">Manage forms</Link>}

                {siteId > 0 && doc.data?.revisions?.length ? (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground flex items-center gap-1.5"><History className="w-3.5 h-3.5" /> Revisions</Label>
                    {doc.data.revisions.map(r => (
                      <div key={r.revision} className="flex items-center justify-between text-xs rounded border px-2 py-1">
                        <span className="font-mono">{r.revision.slice(0, 16)}{r.revision === revision && " (current)"}</span>
                        <Button size="sm" variant="ghost" onClick={() => restore(r.manifestJson, r.revision)} data-testid={`button-restore-${r.revision}`}>Load into draft</Button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </TabsContent>
            </Tabs>
          )}
        </aside>

        {/* Preview column */}
        <section id="pane-preview" className={`min-h-[70dvh] lg:min-h-0 flex-col bg-muted/30 ${draft && pane === "edit" ? "hidden lg:flex" : "flex"}`}>
          <div className="flex items-center gap-2 px-4 py-2 border-b text-xs">
            <span className="font-semibold uppercase tracking-[0.12em] text-muted-foreground">Preview</span>
            <span className="text-muted-foreground">Forms are disabled in preview.</span>
            <div className="ml-auto flex gap-1">
              <Button size="icon" variant={device === "desktop" ? "secondary" : "ghost"} aria-label="Desktop preview" aria-pressed={device === "desktop"} className="h-7 w-7" onClick={() => setDevice("desktop")} data-testid="button-device-desktop"><Monitor className="w-4 h-4" /></Button>
              <Button size="icon" variant={device === "mobile" ? "secondary" : "ghost"} aria-label="Phone preview" aria-pressed={device === "mobile"} className="h-7 w-7" onClick={() => setDevice("mobile")} data-testid="button-device-mobile"><Smartphone className="w-4 h-4" /></Button>
            </div>
          </div>
          {preview.warnings.length > 0 && (
            <ul className="px-4 py-2 border-b text-xs space-y-0.5 bg-primary/5" data-testid="list-warnings">
              {preview.warnings.map(w => <li key={w} className="flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5 text-primary shrink-0" /> {w}</li>)}
              <li className="text-muted-foreground">Bounded local checks only; not a complete security audit.</li>
            </ul>
          )}
          <div className="flex-1 min-h-0 p-4 flex justify-center">
            {draft && preview.html ? (
              <iframe title="Site preview" sandbox="" srcDoc={preview.html} data-testid="iframe-preview"
                className={`h-full max-w-full bg-card border rounded-md shadow-sm transition-[width] ${device === "mobile" ? "w-[390px]" : "w-full"}`} />
            ) : (
              <div className="self-center text-center max-w-sm space-y-2" data-testid="empty-preview">
                <div className="mx-auto w-12 h-12 rounded-full bg-primary/15 flex items-center justify-center"><MessageSquare className="w-5 h-5 text-primary" /></div>
                <p className="font-semibold">Pick a template to begin</p>
                <p className="text-sm text-muted-foreground">Everything here runs without AI. Edit text, colours and sections by hand, then download or publish.</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <Dialog open={pubOpen} onOpenChange={o => pubState.status !== "running" && setPubOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{publishedUrl ? "Update live site" : "Publish saved site"}</DialogTitle>
            <DialogDescription>Publishes the last saved, server-checked version. Your plan's hosting limits and security checks apply.</DialogDescription>
          </DialogHeader>
          {dirty ? (
            <p className="text-sm" data-testid="text-publish-needs-save">You have unsaved changes. Save first so the published site matches what you see.</p>
          ) : (
            <div className="space-y-3">
              <Field label="Subdomain"><Input value={subdomain} onChange={e => setSubdomain(slugify(e.target.value))} data-testid="input-subdomain" /></Field>
              {pubState.status === "running" && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {pubState.detail}</p>}
              {pubState.status === "error" && <p className="text-sm text-destructive" data-testid="text-publish-error">{pubState.detail}</p>}
              {pubState.status === "done" && pubState.url && (
                <p className="text-sm" data-testid="text-publish-url">Live at <a href={pubState.url} target="_blank" rel="noreferrer" className="underline font-medium">{pubState.url}</a></p>
              )}
            </div>
          )}
          <DialogFooter>
            {dirty ? (
              <Button onClick={() => save()} disabled={busy === "save"} data-testid="button-save-before-publish">Save now</Button>
            ) : (
              <Button onClick={publish} disabled={!subdomain || pubState.status === "running" || !doc.data} data-testid="button-publish">
                <Globe className="w-4 h-4" /> {publishedUrl ? t("tpl.updateLive") : t("tpl.publish")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
