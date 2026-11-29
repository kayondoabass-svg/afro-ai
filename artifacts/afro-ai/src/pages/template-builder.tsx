import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TemplateCommandBar } from "@/components/template-command-bar";
import { Link, useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetTemplateSiteCatalog, useListTemplateSites, getListTemplateSitesQueryKey, useCreateTemplateSite,
  useGetTemplateSite, getGetTemplateSiteQueryKey, useSaveTemplateSite, getTemplateSite, getExportTemplateSiteUrl,
  type TemplateSiteDocument,
} from "@workspace/api-client-react";
import {
  templates, palettes, sectionTypes, stockIllustrations, illustrationData, createSite, type SiteManifest, type SiteResources,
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
  AlertTriangle, ShieldCheck, Monitor, Smartphone, FolderOpen, MessageSquare, Search, Loader2,
} from "lucide-react";
import {
  MAX_IMAGES, parseManifest, validateDraft, moveItem, newPostId, sameManifest, parseSseChunk, slugify, isConflict, errorMessage,
} from "@/lib/template-builder";

type Tpl = SiteManifest["template"];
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

  const catalog = useGetTemplateSiteCatalog();
  const list = useListTemplateSites({ query: { enabled: !!user, queryKey: getListTemplateSitesQueryKey() } });
  const doc = useGetTemplateSite(siteId, { query: { enabled: !!user && !!siteId, queryKey: getGetTemplateSiteQueryKey(siteId) } });
  const createWs = useCreateTemplateSite();
  const saveWs = useSaveTemplateSite();

  const [draft, setDraft] = useState<SiteManifest | null>(null);
  const [saved, setSaved] = useState<SiteManifest | null>(null);
  const [revision, setRevision] = useState("");
  const [conflictRevision, setConflictRevision] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [pickName, setPickName] = useState("");
  const initFor = useRef<string>("");

  const dirty = !!draft && !sameManifest(draft, saved);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  // Reset user-specific state when the account changes.
  const prevUser = useRef(userKey);
  useEffect(() => {
    if (prevUser.current !== userKey) {
      prevUser.current = userKey;
      initFor.current = "";
      setDraft(null); setSaved(null); setRevision(""); setConflictRevision(null); setSaveError(null);
      lastGood.current = { html: "", warnings: [] };
      if (siteId) navigate("/template-builder", { replace: true });
    }
  }, [userKey, siteId, navigate]);

  // Initialise draft once per (account, workspace). Later refetches never overwrite the draft.
  useEffect(() => {
    const d = doc.data;
    if (!d || !siteId || d.conversationId !== siteId) return;
    const key = `${userKey}:${siteId}`;
    if (initFor.current === key) return;
    const m = parseManifest(d.manifestJson);
    if (!m) { setSaveError("The saved workspace could not be read."); return; }
    initFor.current = key;
    setDraft(m); setSaved(m); setRevision(d.revision); setConflictRevision(null); setSaveError(null);
  }, [doc.data, siteId, userKey]);

  // Unsaved navigation guard.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  useEffect(() => {
    document.title = "Template Builder — Afro AI | Build a website without AI credits";
    const meta = document.querySelector('meta[name="description"]');
    const prev = meta?.getAttribute("content");
    meta?.setAttribute("content", "Edit a ready-made website template by hand, preview it, download it or publish it. No AI requests, no credits used.");
    return () => { if (prev != null) meta?.setAttribute("content", prev); };
  }, []);

  const confirmLeave = () => !dirtyRef.current || window.confirm("You have unsaved changes. Leave them behind?");

  const openSite = (id: number) => {
    if (id === siteId || !confirmLeave()) return;
    initFor.current = ""; setDraft(null); setSaved(null);
    navigate(`/template-builder?site=${id}`);
  };

  const startLocal = (t: Tpl) => {
    if (!confirmLeave()) return;
    const name = pickName.trim() || templates.find(x => x.id === t)!.label + " site";
    initFor.current = ""; setSaved(null); setRevision("");
    setDraft(createSite(t, name.slice(0, 80)));
    if (siteId) navigate("/template-builder");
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

  const applySaved = (res: TemplateSiteDocument, sent: SiteManifest) => {
    qc.setQueryData(getGetTemplateSiteQueryKey(res.conversationId), res);
    qc.invalidateQueries({ queryKey: getListTemplateSitesQueryKey() });
    setRevision(res.revision);
    setSaved(parseManifest(res.manifestJson) ?? sent);
    setConflictRevision(null); setSaveError(null);
    setLastSavedAt(new Date().toLocaleTimeString());
  };

  const save = async (expected = revision) => {
    if (!draft || !siteId) return;
    if (issues.length) { setSaveError("Fix the highlighted fields before saving."); return; }
    const sent = draft;
    setBusy("save"); setSaveError(null);
    try {
      const res = await saveWs.mutateAsync({ conversationId: siteId, data: { manifestJson: JSON.stringify(sent), expectedRevision: expected } });
      applySaved(res, sent);
      toast({ title: "Saved", description: `Revision ${res.revision.slice(0, 10)} stored. No model requests were made.` });
    } catch (err) {
      if (isConflict(err)) {
        try {
          const latest = await getTemplateSite(siteId);
          setConflictRevision(latest.revision);
        } catch { setConflictRevision(""); }
        setSaveError("This workspace changed somewhere else. Your draft is kept.");
      } else setSaveError(errorMessage(err));
    } finally { setBusy(null); }
  };

  const loadLatest = async () => {
    if (!window.confirm("Replace your draft with the latest saved version?")) return;
    const latest = await qc.fetchQuery({ queryKey: getGetTemplateSiteQueryKey(siteId), queryFn: () => getTemplateSite(siteId) });
    const m = parseManifest(latest.manifestJson);
    if (m) { setDraft(m); setSaved(m); setRevision(latest.revision); setConflictRevision(null); setSaveError(null); }
  };

  const createWorkspace = async () => {
    if (!draft) return;
    setBusy("create"); setSaveError(null);
    try {
      const created = await createWs.mutateAsync({ data: { name: draft.name, template: draft.template } });
      const sent = draft;
      let final = created;
      if (!sameManifest(parseManifest(created.manifestJson), sent) && !validateDraft(sent).length) {
        final = await saveWs.mutateAsync({ conversationId: created.conversationId, data: { manifestJson: JSON.stringify(sent), expectedRevision: created.revision } });
      }
      qc.setQueryData(getGetTemplateSiteQueryKey(final.conversationId), final);
      qc.invalidateQueries({ queryKey: getListTemplateSitesQueryKey() });
      initFor.current = `${userKey}:${final.conversationId}`;
      setRevision(final.revision); setSaved(parseManifest(final.manifestJson) ?? sent);
      setLastSavedAt(new Date().toLocaleTimeString());
      navigate(`/template-builder?site=${final.conversationId}`);
      toast({ title: "Workspace saved", description: "Reopen it any time from your saved workspaces." });
    } catch (err) { setSaveError(errorMessage(err)); } finally { setBusy(null); }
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
      await qc.refetchQueries({ queryKey: getGetTemplateSiteQueryKey(siteId) });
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
    if (!d || dirty || !draft) return;
    setPubState({ status: "running", detail: "Starting" });
    try {
      const r = await fetch("/api/publish", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subdomain, title: draft.name, htmlContent: d.html, conversationId: siteId }) });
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
      if (outcome.url) setPubState({ status: "done", url: outcome.url });
      else setPubState({ status: "error", detail: outcome.error || "The publisher finished without confirming a live address." });
    } catch (err) { setPubState({ status: "error", detail: errorMessage(err) }); }
  };

  const restore = (json: string, rev: string) => {
    const m = parseManifest(json);
    if (!m) { toast({ title: "Revision unreadable", variant: "destructive" }); return; }
    setDraft(m);
    toast({ title: "Revision loaded into draft", description: `From ${rev.slice(0, 10)}. Save to keep it as a new revision.` });
  };

  const loadingDoc = !!siteId && !!user && doc.isLoading;
  const docError = !!siteId && !!user && doc.isError;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-background">
      {/* Top bar */}
      <div className="border-b px-4 py-3 flex flex-wrap items-center gap-3 bg-card/60">
        <div className="min-w-0">
          <h1 className="text-lg font-bold leading-tight" data-testid="text-builder-heading">Template Builder</h1>
          <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="text-no-ai">
            <ShieldCheck className="w-3.5 h-3.5 text-primary" /> 0 model requests. Works when AI credits run out. Hosting and storage limits still apply.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {draft && (
            <span data-testid="status-save" className={`text-xs px-2 py-1 rounded border font-mono ${dirty ? "border-primary/60 text-foreground bg-primary/10" : "text-muted-foreground"}`}>
              {!siteId ? "Local draft" : !revision ? "Setup not saved" : dirty ? "Unsaved changes" : lastSavedAt ? `Saved ${lastSavedAt}` : "Saved"}
            </span>
          )}
          {draft && user && siteId > 0 && (
            <Button size="sm" onClick={() => save()} disabled={(!dirty && !!revision) || busy === "save"} data-testid="button-save">
              {busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save
            </Button>
          )}
          {draft && user && !siteId && (
            <Button size="sm" onClick={createWorkspace} disabled={busy === "create" || issues.length > 0} data-testid="button-create-workspace">
              <CloudUpload className="w-4 h-4" /> Save as workspace
            </Button>
          )}
          {draft && !user && (
            <Button size="sm" variant="outline" asChild data-testid="link-signin-save"><Link href="/login">Sign in to save</Link></Button>
          )}
          {draft && <Button size="sm" variant="outline" onClick={downloadHtml} disabled={issues.length > 0} data-testid="button-download-html"><Download className="w-4 h-4" /> HTML</Button>}
          {draft && siteId > 0 && <Button size="sm" variant="outline" onClick={downloadZip} disabled={busy === "zip"} data-testid="button-download-zip"><FileArchive className="w-4 h-4" /> ZIP</Button>}
          {draft && siteId > 0 && (
            <Button size="sm" variant="secondary" onClick={() => { setSubdomain(s => s || slugify(draft.name)); setPubState({ status: "idle" }); setPubOpen(true); }} data-testid="button-open-publish">
              <Globe className="w-4 h-4" /> Publish
            </Button>
          )}
        </div>
      </div>

      {(saveError || conflictRevision !== null) && (
        <div className="mx-4 mt-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm flex flex-wrap items-center gap-2" data-testid="alert-save-error">
          <AlertTriangle className="w-4 h-4 text-destructive" /> <span className="flex-1">{saveError}</span>
          {conflictRevision !== null && (
            <>
              <Button size="sm" variant="outline" onClick={loadLatest} data-testid="button-load-latest">Load saved version</Button>
              {conflictRevision && <Button size="sm" onClick={() => save(conflictRevision)} data-testid="button-overwrite">Save my draft over it</Button>}
            </>
          )}
          {conflictRevision === null && siteId > 0 && <Button size="sm" variant="outline" onClick={() => save()} data-testid="button-retry-save">Retry</Button>}
        </div>
      )}

      <div className="flex-1 min-h-0 grid lg:grid-cols-[400px_1fr]">
        {/* Editor column */}
        <aside className="border-r min-h-0 overflow-y-auto">
          {/* Workspaces */}
          <section className="p-4 border-b space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Start from a template</h2>
            </div>
            <Input placeholder="Your site name" value={pickName} maxLength={80} onChange={e => setPickName(e.target.value)} data-testid="input-new-name" />
            <div className="grid grid-cols-2 gap-2">
              {templates.map(t => (
                <button key={t.id} type="button" onClick={() => startLocal(t.id)} data-testid={`button-template-${t.id}`}
                  className="text-left rounded-md border p-2.5 hover:border-primary hover:bg-primary/5 transition-colors">
                  <div className="text-sm font-semibold">{t.label}</div>
                  <div className="text-[11px] text-muted-foreground line-clamp-2">{t.headline}</div>
                </button>
              ))}
            </div>
            {user ? (
              <div className="space-y-1.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground flex items-center gap-1.5"><FolderOpen className="w-3.5 h-3.5" /> Saved workspaces</h3>
                {list.isLoading ? <Skeleton className="h-8 w-full" /> : list.isError ? (
                  <button className="text-xs underline" onClick={() => list.refetch()} data-testid="button-retry-list">Could not load. Retry</button>
                ) : list.data?.length ? list.data.map(w => (
                  <button key={w.conversationId} onClick={() => openSite(w.conversationId)} data-testid={`button-open-site-${w.conversationId}`}
                    className={`w-full text-left text-sm px-2.5 py-1.5 rounded border ${w.conversationId === siteId ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted"}`}>
                    {w.name}
                  </button>
                )) : <p className="text-xs text-muted-foreground">No saved workspaces yet. Pick a template, then Save as workspace.</p>}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Browsing, editing and HTML download work without an account. <Link href="/login" className="underline">Sign in</Link> to save, add photos, export ZIP and publish.</p>
            )}
            <p className="text-xs text-muted-foreground">Need something custom? <Link href={user ? "/chat" : "/login"} className="underline" data-testid="link-ai-chat">Open AI chat</Link> (uses credits).</p>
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
              <div className="mb-4"><TemplateCommandBar manifest={draft} onChange={setDraft} /></div>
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
                <Field label="Footer text"><Input value={draft.footerText} maxLength={300} onChange={e => update({ footerText: e.target.value })} data-testid="input-footer-text" /></Field>
              </TabsContent>

              <TabsContent value="style" className="space-y-4 mt-4">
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
                <Field label="Footer"><Segmented value={draft.footer} options={["simple", "columns"] as const} onChange={v => update({ footer: v })} testid="button-footer" /></Field>
                <Field label="Feature layout"><Segmented value={draft.featureLayout} options={["cards", "list", "grid"] as const} onChange={v => update({ featureLayout: v })} testid="button-layout" /></Field>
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
                ) : <p className="text-xs text-muted-foreground">Save as a workspace to add your own photos.</p>}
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
                <Field label="Form ID (optional)" hint="Connect an active form from your Forms service. Setup is required if you have none. The server verifies it on save.">
                  <Input type="number" min={1} value={draft.formId ?? ""} onChange={e => { const n = Number(e.target.value); update({ formId: Number.isInteger(n) && n > 0 ? n : undefined }); }} data-testid="input-form-id" />
                </Field>
                {user && <Link href="/forms" className="text-xs underline" data-testid="link-forms">Open Forms</Link>}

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
        <section className="min-h-[70dvh] lg:min-h-0 flex flex-col bg-muted/30">
          <div className="flex items-center gap-2 px-4 py-2 border-b text-xs">
            <span className="font-semibold uppercase tracking-[0.12em] text-muted-foreground">Preview</span>
            <span className="text-muted-foreground">Rendered on this device. Form submissions are disabled here.</span>
            <div className="ml-auto flex gap-1">
              <Button size="icon" variant={device === "desktop" ? "secondary" : "ghost"} className="h-7 w-7" onClick={() => setDevice("desktop")} data-testid="button-device-desktop"><Monitor className="w-4 h-4" /></Button>
              <Button size="icon" variant={device === "mobile" ? "secondary" : "ghost"} className="h-7 w-7" onClick={() => setDevice("mobile")} data-testid="button-device-mobile"><Smartphone className="w-4 h-4" /></Button>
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
                className={`h-full bg-card border rounded-md shadow-sm transition-[width] ${device === "mobile" ? "w-[390px]" : "w-full"}`} />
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
            <DialogTitle>Publish saved site</DialogTitle>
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
                <Globe className="w-4 h-4" /> Publish
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
