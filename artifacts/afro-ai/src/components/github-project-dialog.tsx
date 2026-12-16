import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FULLSTACK_EXPORT_NOTICE } from "@/lib/fullstack-project";

export function githubFileKind(file: { encoding?: string; language?: string }): "binary asset" | "text" {
  return file.encoding === "base64" || file.language === "binary" ? "binary asset" : "text";
}

export function githubRepositoryUrl(text: string): string | null {
  // Extract a complete link, never a root-looking prefix of a /tree or /blob
  // URL.
  for (const match of text.match(/https:\/\/github\.com\/[^\s<>"']+/g) || []) {
    const candidate = match.replace(/[.,)!?]+$/, "");
    try {
      const url = new URL(candidate);
      if (url.origin === "https://github.com" && !url.search && !url.hash &&
          /^\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname) &&
          ![".", ".."].includes(url.pathname.split("/")[2])) return candidate;
    } catch {}
  }
  return null;
}

export interface ParsedGithubImportUrl {
  repoUrl: string;
  owner: string;
  repo: string;
  branch?: string;
  subpath?: string;
}

export function parseGithubImportUrl(text: string): ParsedGithubImportUrl | null {
  const candidate = text.trim();
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if (url.origin !== "https://github.com" || url.search || url.hash) return null;
    const rootMatch = url.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/?$/);
    if (rootMatch) {
      const repo = rootMatch[2].replace(/\.git$/, "");
      if ([".", ".."].includes(repo)) return null;
      return { repoUrl: candidate, owner: rootMatch[1], repo };
    }
    const treeMatch = url.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/tree\/([^/]+)(?:\/(.+))?\/?$/);
    if (treeMatch) {
      const owner = treeMatch[1];
      const repo = treeMatch[2].replace(/\.git$/, "");
      if ([".", ".."].includes(repo)) return null;
      const branch = decodeURIComponent(treeMatch[3]);
      const subpath = treeMatch[4] ? decodeURIComponent(treeMatch[4]).replace(/^\/+|\/+$/g, "") : undefined;
      if (subpath && subpath.split("/").some(seg => !seg || seg === "." || seg === "..")) return null;
      return { repoUrl: `https://github.com/${owner}/${repo}`, owner, repo, branch, ...(subpath ? { subpath } : {}) };
    }
  } catch {}
  return null;
}

interface GithubRepoItem {
  fullName: string;
  owner: string;
  name: string;
  url: string;
  defaultBranch: string;
  private: boolean;
  description?: string;
}

async function request(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET", credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(response.status === 409
    ? "The remote branch or project changed. Review the latest changes before trying again."
    : data.error || data.message || `Request failed (${response.status})`);
  return data;
}

export interface GithubImportResult {
  files?: any[];
  repo?: { owner?: string; name?: string; branch?: string; sha?: string; subpath?: string };
  summary?: {
    importedCount?: number;
    excludedCount?: number;
    totalBytes?: number;
    projectKind?: string;
    projectKindLabel?: string;
    skippedForBudgetCount?: number;
    sourceCodeOnly?: boolean;
  };
  excluded?: Array<{ path: string; reason: string }>;
}

interface Props {
  open: boolean;
  mode: "import" | "export";
  url?: string;
  initialBranch?: string;
  initialSubpath?: string;
  initialSourceCodeOnly?: boolean;
  selectedImportMode?: "merge" | "replace";
  onImportModeChange?: (mode: "merge" | "replace") => void;
  conversationId: number | null;
  onClose: () => void;
  onImported: (data?: GithubImportResult) => void;
  prepareExport: () => Promise<void>;
  prepareImport?: () => Promise<void>;
}

export function GithubProjectDialog({
  open, mode, url = "", initialBranch = "", initialSubpath = "", initialSourceCodeOnly = false,
  selectedImportMode = "merge", onImportModeChange, conversationId, onClose, onImported, prepareExport, prepareImport,
}: Props) {
  const [repoUrl, setRepoUrl] = useState(url);
  const [repoName, setRepoName] = useState("");
  const [branch, setBranch] = useState(initialBranch);
  const [subpath, setSubpath] = useState(initialSubpath);
  const [sourceCodeOnly, setSourceCodeOnly] = useState(initialSourceCodeOnly);
  const [visibility, setVisibility] = useState("private");
  const [message, setMessage] = useState("Update project from Afro AI");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<any>(null);
  const [imported, setImported] = useState<any>(null);
  const [result, setResult] = useState("");
  const [connected, setConnected] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [repos, setRepos] = useState<GithubRepoItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [repoSearch, setRepoSearch] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const subpathInputRef = useRef<HTMLInputElement>(null);

  const parsedImport = parseGithubImportUrl(repoUrl);
  const validImportUrl = Boolean(parsedImport);
  const effectiveBranch = branch.trim() || parsedImport?.branch || "";
  const effectiveSubpath = subpath.trim() || parsedImport?.subpath || "";
  const isSizeError = /limit|too large|exceeds/i.test(error);

  useEffect(() => {
    if (!open) return;
    setRepoUrl(url);
    const parsedInitial = parseGithubImportUrl(url);
    setBranch(initialBranch || parsedInitial?.branch || "");
    setSubpath(initialSubpath || parsedInitial?.subpath || "");
    setSourceCodeOnly(Boolean(initialSourceCodeOnly));
    setReview(null); setImported(null); setResult(""); setError(""); setConfirmed(false); setVisibility("private"); setConnected(false);
    setRepos([]); setRepoSearch(""); setBranches([]);
    request("/api/github/status").then(s => {
      setConnected(Boolean(s.connected));
      if (s.connected && mode === "import") {
        setReposLoading(true);
        request("/api/github/repos")
          .then(data => { if (Array.isArray(data?.repos)) setRepos(data.repos); })
          .catch(() => {})
          .finally(() => setReposLoading(false));
      }
    }).catch(e => setError(e.message));
  }, [open, url, mode, initialBranch, initialSubpath, initialSourceCodeOnly]);

  const loadBranches = (owner: string, repo: string) => {
    setBranches([]);
    request(`/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`)
      .then(data => {
        if (Array.isArray(data?.branches)) {
          setBranches(data.branches.map((b: any) => String(b.name || "")).filter(Boolean));
        }
      })
      .catch(() => {});
  };

  const selectRepo = (repo: GithubRepoItem) => {
    setRepoUrl(repo.url);
    setBranch(repo.defaultBranch || "");
    setSubpath("");
    setError("");
    loadBranches(repo.owner, repo.name);
  };

  const filteredRepos = repos.filter(r => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return true;
    return r.fullName.toLowerCase().includes(q) || (r.description || "").toLowerCase().includes(q);
  });

  const invalidate = () => { setReview(null); setConfirmed(false); };
  const perform = async (operation: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await operation(); } catch (e) { setError((e as Error).message); invalidate(); }
    finally { setBusy(false); }
  };
  const files = imported?.files || (review?.changes || review?.files || []).filter((f: any) => f.change !== "unchanged");
  const excludedList = imported?.excluded || review?.excluded || [];

  return <Dialog open={open} onOpenChange={v => { if (!v && !busy) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{mode === "import" ? "Import from GitHub" : "Review GitHub export"}</DialogTitle>
        <DialogDescription>
          {mode === "import"
            ? "Pick a repository or paste any GitHub link to bring your code into Afro AI. Build folders and unsupported files are skipped automatically."
            : "Review the changed files before pushing one clean commit to your GitHub repository."}
        </DialogDescription>
      </DialogHeader>

      <details className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer font-medium text-foreground/80">Technical details &amp; limits</summary>
        <p className="mt-1.5 leading-relaxed">
          Safe images and fonts are supported as binary assets alongside text files (up to 2 MB per file, 15 MB per project, and 500 files). Git LFS pointers are excluded; Git LFS objects are not imported or exported. Generated folders and blocked paths are excluded. Importing does not run code.
        </p>
      </details>

      {mode === "export" && <p role="note" className="rounded-md border border-primary/25 bg-primary/5 p-3 text-sm">{FULLSTACK_EXPORT_NOTICE}</p>}

      {error && (
        <div role="alert" className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <p>{error}</p>
          {mode === "import" && isSizeError && (
            <div className="space-y-2 rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-foreground">
              <p className="font-medium">Quick ways to import this repository:</p>
              <div className="flex flex-wrap gap-2">
                {!sourceCodeOnly && (
                  <Button type="button" size="sm" variant="secondary" onClick={() => { setSourceCodeOnly(true); setError(""); }}>
                    Switch to Source code only
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" onClick={() => { setError(""); subpathInputRef.current?.focus(); }}>
                  Import a subfolder
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {!conversationId && <p role="alert" className="text-sm text-destructive">Create or open a conversation first.</p>}

      {!connected && <Button variant="outline" onClick={() => {
        const returnParams = new URLSearchParams(window.location.search);
        returnParams.delete("github");
        returnParams.delete("reason");
        if (conversationId && !returnParams.get("conversationId") && !returnParams.get("conversation")) {
          returnParams.set("conversationId", String(conversationId));
        }
        const returnQuery = returnParams.toString();
        const returnTo = window.location.pathname + (returnQuery ? `?${returnQuery}` : "");
        try {
          window.sessionStorage.setItem("afro_github_import_return", JSON.stringify({
            conversationId,
            repoUrl: mode === "import" ? repoUrl.trim() : "",
            branch: mode === "import" ? effectiveBranch : branch.trim(),
            subpath: mode === "import" ? effectiveSubpath : "",
            sourceCodeOnly: mode === "import" ? sourceCodeOnly : false,
            mode,
            importMode: selectedImportMode,
            returnTo,
          }));
        } catch {
          // Best-effort: returnTo still preserves conversationId in the URL.
        }
        window.location.href = `/api/github/connect?returnTo=${encodeURIComponent(returnTo)}`;
      }}>Connect GitHub with OAuth</Button>}

      {!imported && !result && <fieldset disabled={busy} className="space-y-3">
        {mode === "import" ? <>
          {connected && (reposLoading || repos.length > 0) && (
            <div className="space-y-1.5">
              <Label htmlFor="repo-search">Your GitHub repositories</Label>
              <Input
                id="repo-search"
                value={repoSearch}
                onChange={e => setRepoSearch(e.target.value)}
                placeholder="Search your repositories…"
              />
              {reposLoading ? (
                <p className="text-xs text-muted-foreground">Loading your repositories…</p>
              ) : (
                <div className="max-h-36 overflow-y-auto rounded-md border divide-y divide-border/50">
                  {filteredRepos.length === 0 ? (
                    <p className="p-2 text-xs text-muted-foreground">No matching repositories. You can paste any GitHub URL below.</p>
                  ) : filteredRepos.map(r => {
                    const selected = parsedImport?.owner === r.owner && parsedImport?.repo === r.name;
                    return (
                      <button
                        key={r.fullName}
                        type="button"
                        onClick={() => selectRepo(r)}
                        className={`flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted/70 ${selected ? "bg-primary/10 text-foreground font-medium" : "text-foreground/90"}`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono">{r.fullName}</div>
                          {r.description && <div className="truncate text-[11px] text-muted-foreground">{r.description}</div>}
                        </div>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {r.private ? "Private" : "Public"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="repo-url">GitHub repository URL (supports /tree/branch/folder)</Label>
            <Input
              id="repo-url"
              value={repoUrl}
              onChange={e => {
                const next = e.target.value;
                setRepoUrl(next);
                const parsed = parseGithubImportUrl(next);
                if (parsed?.branch) setBranch(parsed.branch);
                if (parsed?.subpath) setSubpath(parsed.subpath);
              }}
              placeholder="https://github.com/owner/repository"
            />
            {parsedImport && (parsedImport.branch || parsedImport.subpath) && (
              <p className="text-xs text-emerald-500">
                Normalized link: {parsedImport.owner}/{parsedImport.repo}
                {parsedImport.branch ? ` · branch ${parsedImport.branch}` : ""}
                {parsedImport.subpath ? ` · folder ${parsedImport.subpath}` : ""}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="repo-branch">Branch (optional)</Label>
              {branches.length > 0 ? (
                <select
                  id="repo-branch"
                  className="w-full rounded border bg-background p-2 text-sm"
                  value={branch}
                  onChange={e => { setBranch(e.target.value); invalidate(); }}
                >
                  <option value="">Repository default</option>
                  {branches.map(b => <option key={b} value={b}>{b}</option>)}
                </select>
              ) : (
                <Input id="repo-branch" value={branch} onChange={e => { setBranch(e.target.value); invalidate(); }} placeholder="Repository default" />
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="repo-subpath">Subfolder (optional)</Label>
              <Input
                ref={subpathInputRef}
                id="repo-subpath"
                value={subpath}
                onChange={e => setSubpath(e.target.value)}
                placeholder="e.g. apps/web or client"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="import-mode">Existing project files</Label>
            <select id="import-mode" className="w-full rounded border bg-background p-2 text-sm" value={selectedImportMode} onChange={e => { const next = e.target.value as "merge" | "replace"; onImportModeChange?.(next); setConfirmed(false); }}>
              <option value="merge">Merge (keep other files, overwrite matching paths)</option>
              <option value="replace">Replace all existing project files</option>
            </select>
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input
              id="source-code-only"
              type="checkbox"
              className="mt-1"
              checked={sourceCodeOnly}
              onChange={e => setSourceCodeOnly(e.target.checked)}
            />
            <span>Source code only (skip images &amp; fonts for faster, lighter imports)</span>
          </label>

          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
            <span>I confirm {selectedImportMode === "replace" ? "replacing all existing project files" : "merging and overwriting matching paths"}.</span>
          </label>

          <Button disabled={!conversationId || !validImportUrl || !confirmed || busy} onClick={() => perform(async () => {
            await prepareImport?.();
            const payload: Record<string, unknown> = {
              conversationId,
              url: parsedImport!.repoUrl,
              branch: effectiveBranch || undefined,
              mode: selectedImportMode,
            };
            if (effectiveSubpath) payload.subpath = effectiveSubpath;
            if (sourceCodeOnly) payload.sourceCodeOnly = true;
            const data = await request("/api/github/import", payload);
            setImported(data); onImported(data);
          })}>{busy ? "Importing…" : "Import project files"}</Button>
        </> : <>
          <Label htmlFor="repo-name">Repository name</Label>
          <Input id="repo-name" value={repoName} onChange={e => { setRepoName(e.target.value); invalidate(); }} />
          <Label htmlFor="repo-visibility">Visibility for new repository</Label>
          <select id="repo-visibility" className="w-full rounded border bg-background p-2" value={visibility} onChange={e => { setVisibility(e.target.value); invalidate(); }}>
            <option value="private">Private</option>
            <option value="public">Public — anyone can read these files</option>
          </select>
          <Label htmlFor="repo-branch">Branch (optional; repository default)</Label>
          <Input id="repo-branch" value={branch} onChange={e => { setBranch(e.target.value); invalidate(); }} />
          <Label htmlFor="commit-message">Commit message</Label>
          <Input id="commit-message" value={message} onChange={e => setMessage(e.target.value)} />
          <Button disabled={!conversationId || !repoName.trim() || !connected || busy} onClick={() => perform(async () => {
            await prepareExport();
            setReview(await request("/api/github/export/preview", { conversationId, repoName: repoName.trim(), branch: branch.trim() || undefined, visibility }));
            setConfirmed(false);
          })}>{busy ? "Loading…" : "Review changed files"}</Button>
        </>}
      </fieldset>}

      {(imported || review) && <section className="space-y-2.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{imported ? "Imported files" : "Changes to commit"} ({files.length})</p>
          {imported?.summary?.projectKindLabel && (
            <span className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
              {imported.summary.projectKindLabel}
            </span>
          )}
        </div>
        <p className="font-mono text-xs break-all">
          {imported
            ? `${imported.repo?.owner}/${imported.repo?.name} · ${imported.repo?.branch}${imported.repo?.subpath ? ` · /${imported.repo.subpath}` : ""}`
            : `${review.owner}/${review.repoName} · ${review.branch}`}
        </p>
        <ul className="max-h-48 overflow-auto rounded border p-2 text-xs">
          {files.map((f: any, i: number) => (
            <li key={i} className="font-mono break-all py-0.5">
              {f.change || f.status || f.action || ""} {typeof f === "string" ? f : f.path || f.name}
              {typeof f !== "string" && <> <span className="text-muted-foreground">({githubFileKind(f)}{typeof f.bytes === "number" ? `, ${f.bytes} B` : ""})</span></>}
            </li>
          ))}
        </ul>
        {excludedList.length > 0 && (
          <details open className="rounded border border-border/60 bg-muted/20 p-2.5 text-xs">
            <summary className="cursor-pointer font-medium">
              Skipped {excludedList.length} file{excludedList.length === 1 ? "" : "s"} automatically (excluded / unsupported)
            </summary>
            <ul className="mt-1.5 max-h-36 space-y-0.5 overflow-auto text-muted-foreground">
              {excludedList.map((f: any) => <li key={f.path} className="break-all">{f.path}: {f.reason}</li>)}
            </ul>
          </details>
        )}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Commit metadata</summary>
          <p className="mt-1 font-mono break-all">Base commit: {imported?.repo?.sha || review?.baseSha || "New repository"}</p>
        </details>
        {review && !result && <>
          <p className="text-xs text-muted-foreground">One atomic commit. Remote branch changes require a fresh review. Existing repository visibility is not changed.</p>
          <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I reviewed the paths and confirm pushing this commit.</label>
          <Button disabled={busy || !confirmed || !message.trim() || files.length === 0} onClick={() => perform(async () => {
            const data = await request("/api/github/export", { conversationId, repoName: review.repoName, branch: review.branch, visibility, message: message.trim(), expectedSha: review.baseSha });
            setResult(data.repoUrl || data.url || `https://github.com/${review.owner}/${review.repoName}`);
            setError("");
          })}>{busy ? "Pushing…" : "Confirm and push commit"}</Button>
        </>}
      </section>}

      {result && <p className="text-sm">Commit pushed. <a className="underline" href={result} target="_blank" rel="noopener noreferrer">View repository</a></p>}
      <div className="flex flex-wrap justify-end gap-2">
        {imported && <Button disabled={busy} onClick={onClose}>Open workspace</Button>}
        <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
