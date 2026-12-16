import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, Download, Image as ImageIcon, Monitor, RefreshCw, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";

export type WorkspacePreviewTarget =
  | { kind: "website" }
  | { kind: "file"; path: string; content?: string; encoding?: string }
  | { kind: "imported-html"; path: string; content: string }
  | { kind: "evidence"; id: string; label: string }
  | { kind: "proposal"; id: string; label: string }
  | null;

type ConversationFile = { path: string; content?: string; encoding?: string };

type PreviewData = {
  project: { id: number; name: string; type: string };
  hasContent: boolean;
  htmlContent: string;
  label: string | null;
  updatedAt: string | null;
  publishedUrl: string | null;
};

export function ProjectWorkspacePreview({
  conversationId, projectId, projectType, blocked = false, conversationHtml, target, onTargetChange, onOpenFiles,
}: {
  conversationId: number | null;
  projectId: number | null;
  projectType?: string;
  blocked?: boolean;
  conversationHtml?: string | null;
  target: WorkspacePreviewTarget;
  onTargetChange: (target: WorkspacePreviewTarget) => void;
  onOpenFiles?: () => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  useEffect(() => setImageFailed(false), [target?.kind, target && "id" in target ? target.id : ""]);
  const website = useQuery<PreviewData>({
    queryKey: ["/api/projects", projectId, "preview"],
    enabled: !!projectId && target?.kind === "website" && projectType !== "fullstack" && !blocked,
    queryFn: async () => {
      const response = await fetch(`/api/projects/${projectId}/preview`, { credentials: "include" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || body.message || `Preview request failed (${response.status})`);
      }
      return response.json();
    },
  });
  const conversationFiles = useQuery<ConversationFile[]>({
    queryKey: ["/api/d1/project-files", conversationId],
    enabled: !!conversationId && !blocked && projectType !== "fullstack" && !conversationHtml && target?.kind === "website" && (!projectId || (website.isSuccess && !website.data?.hasContent)),
    queryFn: async () => {
      const response = await fetch(`/api/d1/project-files?conversationId=${conversationId}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load imported project files");
      const data = await response.json();
      return Array.isArray(data) ? data : data.files || [];
    },
  });
  const importedHtml = conversationFiles.data?.find(file =>
    file.path === "index.html" && file.encoding !== "base64" && typeof file.content === "string",
  ) ?? conversationFiles.data?.find(file =>
    !file.path.includes("/") && /\.html?$/i.test(file.path) && file.encoding !== "base64" && typeof file.content === "string",
  );

  const imageSrc = target?.kind === "evidence" && conversationId
    ? `/api/conversations/${conversationId}/workbench/evidence/${encodeURIComponent(target.id)}/image`
    : target?.kind === "proposal" && conversationId
      ? `/api/conversations/${conversationId}/workbench/proposals/${encodeURIComponent(target.id)}/image`
      : null;
  const title = target?.kind === "website" ? website.data?.project?.name || "Website preview"
    : target?.kind === "file" ? target.path
    : target?.kind === "imported-html" ? `Preview: ${target.path}`
    : target?.kind === "evidence" || target?.kind === "proposal" ? target.label : "Project preview";
  const previewHtml = projectId ? website.data?.htmlContent : conversationHtml;
  const hasPreview = projectId ? website.data?.hasContent : !!conversationHtml;

  return <aside className="workspace-preview min-h-0 min-w-0 w-full flex flex-1 flex-col border-l border-zinc-800 bg-[#171923]" aria-label="Project preview pane" data-testid="workspace-preview">
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-zinc-800 px-3">
      <div className="flex min-w-0 items-center gap-2">
        <Monitor className="h-4 w-4 shrink-0 text-amber-300" />
        <div className="min-w-0">
          <h2 className="truncate text-xs font-semibold text-zinc-100">{title}</h2>
          <p className="text-[10px] text-zinc-500">{target?.kind === "website" ? "Saved project preview" : target?.kind === "file" ? "Current project file · not a historical revision" : target?.kind === "evidence" ? "Private screenshot evidence" : target?.kind === "proposal" ? "Saved design proposal" : "Select an item from the conversation"}</p>
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button size="icon" variant="ghost" aria-label="Show website preview" title="Website" disabled={(!projectId && !conversationHtml && !conversationId) || projectType === "fullstack" || blocked} className="h-8 w-8 text-zinc-400" onClick={() => onTargetChange({ kind: "website" })}><Monitor className="h-4 w-4" /></Button>
        {target?.kind === "website" && projectId && <Button size="icon" variant="ghost" aria-label="Refresh website preview" title="Refresh preview" className="h-8 w-8 text-zinc-400" onClick={() => void website.refetch()}><RefreshCw className="h-3.5 w-3.5" /></Button>}
        {imageSrc && <a href={imageSrc} target="_blank" rel="noreferrer" aria-label="Open full-size private image" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-white"><ArrowUpRight className="h-4 w-4" /></a>}
      </div>
    </header>
    {(target?.kind === "website" || target?.kind === "imported-html") && (projectId || conversationHtml || conversationId) && projectType !== "fullstack" && !blocked && <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2">
      <div role="group" aria-label="Preview viewport" className="flex rounded-lg bg-zinc-950/50 p-1">
        <button type="button" aria-pressed={viewport === "desktop"} onClick={() => setViewport("desktop")} className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ${viewport === "desktop" ? "bg-zinc-700 text-white" : "text-zinc-400"}`}><Monitor className="h-3.5 w-3.5" />Desktop</button>
        <button type="button" aria-pressed={viewport === "mobile"} onClick={() => setViewport("mobile")} className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ${viewport === "mobile" ? "bg-zinc-700 text-white" : "text-zinc-400"}`}><Smartphone className="h-3.5 w-3.5" />Mobile</button>
      </div>
      <span className="text-[10px] text-zinc-500">Interactive preview · not a screenshot</span>
    </div>}
    <div className="min-h-0 flex-1 overflow-auto bg-[#20212a] p-3">
      {target?.kind === "website" && projectType === "fullstack" && <div role="status" className="mx-auto mt-12 max-w-sm rounded-xl border border-amber-700/40 bg-amber-950/20 p-5 text-center">
        <AlertTriangle className="mx-auto h-5 w-5 text-amber-300" /><h3 className="mt-3 text-sm font-semibold text-zinc-100">Preview unavailable</h3>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">This source-only full-stack project has no runtime preview. Its source files remain available for review and export.</p>
      </div>}
      {target?.kind === "website" && blocked && projectType !== "fullstack" && <div role="status" className="mx-auto mt-12 max-w-sm rounded-xl border border-amber-700/40 bg-amber-950/20 p-5 text-center"><AlertTriangle className="mx-auto h-5 w-5 text-amber-300" /><h3 className="mt-3 text-sm font-semibold text-zinc-100">Preview paused</h3><p className="mt-2 text-xs leading-relaxed text-zinc-400">Project metadata or setup must be verified before its website preview can be loaded.</p></div>}
      {target?.kind === "website" && projectType !== "fullstack" && !blocked && !conversationHtml && (!projectId || (website.isSuccess && !website.data?.hasContent)) && !conversationFiles.isPending && !importedHtml && (conversationFiles.data?.length ?? 0) === 0 && !conversationFiles.isError && <PreviewEmpty text="No page is available yet. Open Project files & review and select an HTML file, or ask Afro AI to create a page first." />}
      {target?.kind === "website" && projectType !== "fullstack" && !blocked && !conversationHtml && (!projectId || (website.isSuccess && !website.data?.hasContent)) && !importedHtml && (conversationFiles.data?.length ?? 0) > 0 && <div className="mx-auto mt-8 max-w-sm rounded-xl border border-zinc-700/70 bg-zinc-900/60 p-5 text-center" data-testid="imported-files-summary">
        <Monitor className="mx-auto h-5 w-5 text-amber-300" />
        <h3 className="mt-3 text-sm font-semibold text-zinc-100">Imported repository files ({conversationFiles.data!.length})</h3>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">This repository does not include a standalone root HTML page to preview directly. Browse or edit the imported source files in Project files &amp; review.</p>
        {onOpenFiles && <Button className="mt-3" size="sm" variant="outline" onClick={onOpenFiles}>Open Project files &amp; review</Button>}
      </div>}
      {target?.kind === "website" && !blocked && !conversationHtml && (!projectId || (website.isSuccess && !website.data?.hasContent)) && importedHtml && <div className="mx-auto mt-8 max-w-sm rounded-xl border border-violet-700/40 bg-violet-950/20 p-5 text-center">
        <Monitor className="mx-auto h-5 w-5 text-violet-300" />
        <h3 className="mt-3 text-sm font-semibold text-zinc-100">Imported website source found</h3>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">Previewing runs this HTML in an isolated browser frame. Local files and build steps may not be available.</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <Button size="sm" onClick={() => onTargetChange({ kind: "imported-html", path: importedHtml.path, content: importedHtml.content! })}>Preview {importedHtml.path}</Button>
          {onOpenFiles && <Button size="sm" variant="outline" onClick={onOpenFiles}>Open Project files &amp; review</Button>}
        </div>
      </div>}
      {target?.kind === "website" && !conversationHtml && (!projectId || (website.isSuccess && !website.data?.hasContent)) && conversationFiles.isError && <div role="alert" className="mx-auto mt-8 max-w-sm rounded-xl border border-rose-900/50 bg-rose-950/20 p-4 text-sm text-rose-200">
        Could not check imported files for an HTML page. Open Project files &amp; review and refresh the file list.
      </div>}
      {target?.kind === "website" && projectType !== "fullstack" && !blocked && projectId && website.isPending && <div role="status" aria-label="Loading website preview" className="mx-auto mt-8 max-w-xl space-y-3"><div className="h-56 animate-pulse rounded-lg bg-zinc-800" /><div className="h-4 w-2/3 animate-pulse rounded bg-zinc-800" /><div className="h-4 w-1/2 animate-pulse rounded bg-zinc-800" /></div>}
      {target?.kind === "website" && !blocked && website.isError && <div role="alert" className="mx-auto mt-8 max-w-sm rounded-xl border border-rose-900/50 bg-rose-950/20 p-4 text-sm text-rose-200"><p>Website preview could not load. {website.error.message}</p><Button variant="outline" size="sm" className="mt-3 border-rose-900" onClick={() => void website.refetch()}>Retry preview</Button></div>}
      {target?.kind === "website" && projectType !== "fullstack" && !blocked && (website.data || (!projectId && conversationHtml)) && (hasPreview
        ? <div data-testid="website-preview-frame" className={`mx-auto h-full min-h-[420px] w-full overflow-hidden rounded-lg border border-zinc-700 bg-white shadow-xl ${viewport === "mobile" ? "max-w-[390px]" : "max-w-5xl"}`}>
          <iframe title={`Saved website preview${website.data?.project?.name ? `: ${website.data.project.name}` : ""}`} srcDoc={previewHtml || ""} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" className="h-full min-h-[420px] w-full border-0" />
        </div>
        : <PreviewEmpty text="No saved website content yet. Build a page in this conversation and it will appear here." />)}
      {target?.kind === "imported-html" && <div data-testid="imported-html-preview-frame" className={`mx-auto h-full min-h-[420px] w-full overflow-hidden rounded-lg border border-zinc-700 bg-white shadow-xl ${viewport === "mobile" ? "max-w-[390px]" : "max-w-5xl"}`}>
        {!blocked
          ? <iframe title={`Imported HTML preview: ${target.path}`} srcDoc={target.content} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" className="h-full min-h-[420px] w-full border-0" />
          : <PreviewEmpty text="Preview paused until project metadata is verified." />}
      </div>}
      {imageSrc && !imageFailed && <div className="flex min-h-full items-start justify-center">
        <img src={imageSrc} alt={title || "Private project image"} className="max-h-full max-w-full rounded-md border border-zinc-700 bg-zinc-950 object-contain shadow-lg" onError={() => setImageFailed(true)} />
      </div>}
      {imageSrc && imageFailed && <div role="alert" className="mx-auto mt-12 max-w-sm rounded-xl border border-amber-800/50 bg-amber-950/20 p-5 text-center text-sm text-amber-100"><AlertTriangle className="mx-auto h-5 w-5" /><p className="mt-3 font-medium">This saved image is unavailable</p><p className="mt-1 text-xs leading-relaxed text-zinc-400">The private image could not be retrieved for this conversation.</p></div>}
      {target?.kind === "file" && (target.encoding === "base64"
        ? <PreviewEmpty text="Binary project files cannot be read as text here. Use the project file download instead." />
        : target.content === undefined
          ? <PreviewEmpty text="This file's text could not be loaded. Reopen it from the project files panel." />
          : <pre className="max-w-full overflow-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-700 bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-200">{target.content}</pre>)}
      {!target && <PreviewEmpty text="Start a project to see its website here, or open a saved image from the conversation." />}
      {target?.kind === "evidence" && !conversationId && <PreviewEmpty text="This evidence is not available without its saved conversation." />}
      {target?.kind === "proposal" && !conversationId && <PreviewEmpty text="This proposal is not available without its saved conversation." />}
      {target?.kind === "evidence" && !imageSrc && <PreviewEmpty text="No owned screenshot image is available for this activity." />}
    </div>
    {target?.kind !== "website" && target && <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-zinc-800 px-3 py-2 text-[10px] text-zinc-500"><span className="truncate">{target.kind === "file" || target.kind === "imported-html" ? target.path : target.label}</span>{imageSrc ? <a href={imageSrc} download className="inline-flex shrink-0 items-center gap-1 text-zinc-300 hover:text-white"><Download className="h-3 w-3" />Download</a> : <span className="inline-flex shrink-0 items-center gap-1"><ArrowUpRight className="h-3 w-3" />Conversation-owned</span>}</footer>}
  </aside>;
}

function PreviewEmpty({ text }: { text: string }) {
  return <div className="mx-auto mt-12 max-w-sm rounded-xl border border-dashed border-zinc-700 bg-zinc-900/40 p-6 text-center">
    <ImageIcon className="mx-auto h-5 w-5 text-zinc-500" />
    <p className="mt-3 text-xs leading-relaxed text-zinc-400">{text}</p>
  </div>;
}
