import { useMemo, useState } from "react";
import { ArrowLeft, Check, Copy, Download, Eye, FileSpreadsheet, FileText, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sanitizeCsvText } from "@shared/ui-card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { isIos } from "./media-download-link";
import { classifyDocumentArchetype, markdownToDocumentBody } from "./document-markdown";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function extractDocumentTitle(markdown: string, fallback = "afro-ai-document"): string {
  const heading = (markdown || "").match(/^\s*#{1,2}\s+(.+)$/m)?.[1]?.trim();
  const raw = (heading || fallback)
    .replace(/[*_`#[\]()]/g, "")
    .trim();
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "afro-ai-document";
}

function csvCell(value: string): string {
  const clean = value.trim();
  if (/[",\n\r]/.test(clean)) return `"${clean.replace(/"/g, '""')}"`;
  return clean;
}

/**
 * Extracts a downloadable CSV string from either a ```csv fenced block
 * or the first Markdown table in the assistant's document response.
 */
export function extractCsvFromMarkdown(markdown: string): string | null {
  const fenced = (markdown || "").match(/```csv\s*\n([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) return fenced[1].trim();

  const lines = (markdown || "").split(/\r?\n/);
  const rows: string[][] = [];
  let inTable = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 2) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      const isSeparator = cells.every((c) => /^:?-{2,}:?$/.test(c));
      if (!isSeparator) {
        rows.push(cells);
      }
      inTable = true;
    } else if (inTable) {
      break;
    }
  }

  if (rows.length < 2) return null;
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

/**
 * Converts Markdown into a clean, print-ready A4 HTML document (XSS-safe).
 */
export function markdownToCleanDocumentHtml(markdown: string, title = "Document"): string {
  const archetype = classifyDocumentArchetype(markdown, title);
  const body = markdownToDocumentBody(markdown);

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Calibri, Arial, sans-serif; color: #18181b; line-height: 1.55; font-size: 11pt; max-width: 760px; margin: 0 auto; padding: 20px; }
  h1 { font-size: 22pt; margin: 0 0 12pt; color: #111827; border-bottom: 3px solid #bd8a18; padding: 0 0 9pt; break-after: avoid; }
  h2 { font-size: 15pt; margin: 18pt 0 8pt; color: #1f2937; border-bottom: 1px solid #e5e7eb; padding-bottom: 4pt; break-after: avoid; }
  h3 { font-size: 12pt; margin: 12pt 0 5pt; color: #111827; break-after: avoid; }
  p { margin: 5pt 0 9pt; orphans: 3; widows: 3; }
  ul, ol { margin: 5pt 0 11pt 18pt; padding: 0; }
  li { margin: 3pt 0; }
  hr { border: 0; border-top: 1px solid #e5e7eb; margin: 14pt 0; }
  table { width: 100%; border-collapse: collapse; margin: 11pt 0; font-size: 10pt; break-inside: avoid; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { border: 1px solid #d1d5db; padding: 7pt 8pt; text-align: left; vertical-align: top; }
  th { background: #f3f4f6; font-weight: 600; }
  tbody tr:nth-child(even) { background: #fafafa; }
  blockquote { margin: 10pt 0; padding: 8pt 12pt; border-left: 3px solid #bd8a18; background: #faf9f6; break-inside: avoid; }
  code, pre { font-family: Consolas, monospace; background: #f3f4f6; }
  code { padding: 1px 4px; border-radius: 3px; font-size: 9.5pt; }
  pre { white-space: pre-wrap; padding: 9pt; border-radius: 5pt; break-inside: avoid; }
  .answer-key { break-before: page; page-break-before: always; }
  .diagram-block { margin: 16pt 0; break-inside: avoid; }
  .diagram-block svg { display: block; width: 100%; height: auto; }
  .diagram-block figcaption { margin-top: 4pt; color: #52525b; font-size: 9pt; }
  .diagram-block details { display: none; }
  .document-slides h2 { margin: 16pt 0 8pt; padding: 10pt; background: #f8f5ed; border: 1px solid #e8dcc0; border-radius: 6pt; }
  .document-career h1 { border-bottom-color: #334155; }
  .document-business h1 { border-bottom-color: #bd8a18; }
  .document-table th { background: #f4efe3; }
  @media print { body { padding: 0; } }
</style>
</head>
<body class="document-${archetype}">${body}</body>
</html>`;
}

// Returns false when iOS handled it, because nothing has been saved yet.
function triggerBlobDownload(blob: Blob, filename: string, onUnsupported: () => void): boolean {
  if (isIos()) {
    // A download link would replace the app with a file page that has no Back button.
    const file = new File([blob], filename, { type: blob.type });
    if (typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      navigator.share({ files: [file] }).catch(() => {});
    } else onUnsupported();
    return false;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function DocumentExportBar({ content, label }: { content: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const { toast } = useToast();
  const csvData = extractCsvFromMarkdown(content);
  const slug = extractDocumentTitle(content, label || "afro-ai-document");
  const documentHtml = useMemo(() => markdownToCleanDocumentHtml(content, label || "Document"), [content, label]);

  const download = (blob: Blob, filename: string) => triggerBlobDownload(blob, filename, () =>
    toast({ title: "Saving files isn't available here", description: "Use Copy, or open Afro AI in Safari." }));

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({ title: "Copy unavailable", description: "Your browser blocked clipboard access. You can still download the document." });
    }
  };

  const handleDownloadWord = () => {
    const html = markdownToCleanDocumentHtml(content, label || "Document");
    const blob = new Blob(["\ufeff", html], { type: "application/msword;charset=utf-8" });
    download(blob, `${slug}.doc`);
  };

  const handlePrintPdf = () => {
    const html = markdownToCleanDocumentHtml(content, label || "Document");
    // Use a hidden srcDoc iframe for Print/PDF (window.open with noopener returns null per browser spec).
    try {
      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.width = "1px";
      iframe.style.height = "1px";
      iframe.style.opacity = "0";
      iframe.style.pointerEvents = "none";
      iframe.style.border = "0";
      iframe.style.left = "-10000px";
      iframe.setAttribute("aria-hidden", "true");
      iframe.title = "Print document";
      iframe.srcdoc = html;
      document.body.appendChild(iframe);
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          toast({ title: "Print dialog opened", description: "Choose Save as PDF to keep a copy without leaving chat." });
        } catch {
          toast({ title: "Could not open print dialog", description: "Use Download Word instead, or try printing again." });
        }
        const cleanup = () => iframe.remove();
        iframe.contentWindow?.addEventListener("afterprint", cleanup, { once: true });
        setTimeout(cleanup, 60_000);
      };
      return;
    } catch {
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      if (download(blob, `${slug}-print.html`)) toast({ title: "Printable document saved", description: "Open the downloaded file to print or save as PDF." });
    }
  };

  const handleDownloadCsv = () => {
    if (!csvData) return;
    const safeCsv = sanitizeCsvText(csvData);
    const blob = new Blob(["\ufeff", safeCsv], { type: "text/csv;charset=utf-8" });
    if (download(blob, `${slug}.csv`)) toast({ title: "CSV saved", description: "The table has been downloaded." });
  };

  const handleDownloadMarkdown = () => {
    if (download(new Blob([content], { type: "text/markdown;charset=utf-8" }), `${slug}.md`)) toast({ title: "Markdown saved", description: "The document has been downloaded." });
  };

  const isSlides = /\b(slides?|ppt|pptx|presentation)\b/i.test(label || "");

  return (
    <>
    <div className="space-y-1.5 pt-2 border-t border-[var(--chat-border)]" data-testid="document-export-bar">
      {isSlides && (
        <p className="text-[11px] text-[var(--chat-fg-muted)]" data-testid="document-slides-note">
          Copy-ready slide outline — export as Word or Print/PDF below (native .pptx download not yet available).
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
      <Button type="button" variant="outline" size="sm"
        className="min-h-11 px-3 text-xs border-[var(--chat-border)] bg-[var(--chat-surface)] text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] gap-1.5"
        onClick={() => setPreviewOpen(true)} data-testid="button-document-preview">
        <Eye className="w-3.5 h-3.5" />Preview
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 px-2.5 text-xs border-[var(--chat-border)] bg-[var(--chat-surface)] text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] gap-1.5"
        onClick={() => void handleCopy()}
        data-testid="button-export-copy"
      >
        {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        {copied ? "Copied" : "Copy"}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 px-2.5 text-xs border-[var(--chat-border)] bg-[var(--chat-surface)] text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] gap-1.5"
        onClick={handlePrintPdf}
        data-testid="button-export-pdf"
      >
        <Printer className="w-3.5 h-3.5" />
        Save PDF (A4)
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 px-2.5 text-xs border-[var(--chat-border)] bg-[var(--chat-surface)] text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] gap-1.5"
        onClick={handleDownloadWord}
        data-testid="button-export-word"
      >
        <FileText className="w-3.5 h-3.5" />
        Download Word
      </Button>
      {csvData && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs border-[var(--chat-border)] bg-[var(--chat-surface)] text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] gap-1.5"
          onClick={handleDownloadCsv}
          data-testid="button-export-csv"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Download CSV
        </Button>
      )}
      <Button type="button" variant="outline" size="sm"
        className="min-h-11 px-3 text-xs border-[var(--chat-border)] bg-[var(--chat-surface)] text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] gap-1.5"
        onClick={handleDownloadMarkdown} data-testid="button-export-markdown">
        <Download className="w-3.5 h-3.5" />Markdown
      </Button>
      </div>
    </div>
    <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
      <DialogContent className="flex h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:h-[92dvh] sm:w-[calc(100%-2rem)] sm:max-w-5xl sm:rounded-xl sm:border">
        <div className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center gap-2 border-b bg-background px-3 py-2 sm:px-4">
          <Button type="button" variant="outline" className="min-h-11 shrink-0 gap-2" onClick={() => setPreviewOpen(false)} data-testid="button-document-back">
            <ArrowLeft className="h-4 w-4" />Back to chat
          </Button>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{label || extractDocumentTitle(content, "Document")}</span>
          <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={() => void handleCopy()} data-testid="button-preview-copy">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}Copy
          </Button>
          <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={handlePrintPdf} data-testid="button-preview-print">
            <Printer className="h-4 w-4" />Print / PDF
          </Button>
          <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={handleDownloadWord} data-testid="button-preview-word">
            <FileText className="h-4 w-4" />Word
          </Button>
          {csvData && <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={handleDownloadCsv} data-testid="button-preview-csv">
            <FileSpreadsheet className="h-4 w-4" />CSV
          </Button>}
        </div>
        <DialogHeader className="sr-only">
          <DialogTitle>{label || "Document preview"}</DialogTitle>
          <DialogDescription>Review your document here. Use Back to chat to return without leaving this page.</DialogDescription>
        </DialogHeader>
        <iframe title={`${label || "Document"} preview`} srcDoc={documentHtml} sandbox="" className="min-h-0 w-full flex-1 bg-white" data-testid="iframe-document-preview" />
      </DialogContent>
    </Dialog>
    </>
  );
}
