import { useState } from "react";
import { Check, Copy, FileSpreadsheet, FileText, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sanitizeCsvText } from "@shared/ui-card";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*(.+?)\*/g, "<em>$1</em>");
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  return out;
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
  const lines = (markdown || "").split(/\r?\n/);
  const bodyParts: string[] = [];
  let inList: "ul" | "ol" | null = null;
  let tableRows: string[][] = [];

  const flushList = () => {
    if (inList) {
      bodyParts.push(`</${inList}>`);
      inList = null;
    }
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const [head, ...rest] = tableRows;
    const thead = `<thead><tr>${head.map((c) => `<th>${renderInline(c)}</th>`).join("")}</tr></thead>`;
    const tbody = rest.length
      ? `<tbody>${rest.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`).join("")}</tbody>`
      : "";
    bodyParts.push(`<table>${thead}${tbody}</table>`);
    tableRows = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 2) {
      flushList();
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) {
        tableRows.push(cells);
      }
      continue;
    }
    flushTable();

    if (!trimmed) {
      flushList();
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      flushList();
      bodyParts.push("<hr />");
      continue;
    }

    const h1 = trimmed.match(/^#\s+(.+)$/);
    if (h1) {
      flushList();
      bodyParts.push(`<h1>${renderInline(h1[1])}</h1>`);
      continue;
    }
    const h2 = trimmed.match(/^##\s+(.+)$/);
    if (h2) {
      flushList();
      bodyParts.push(`<h2>${renderInline(h2[1])}</h2>`);
      continue;
    }
    const h3 = trimmed.match(/^###\s+(.+)$/);
    if (h3) {
      flushList();
      bodyParts.push(`<h3>${renderInline(h3[1])}</h3>`);
      continue;
    }

    const ul = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ul) {
      if (inList !== "ul") {
        flushList();
        bodyParts.push("<ul>");
        inList = "ul";
      }
      bodyParts.push(`<li>${renderInline(ul[1])}</li>`);
      continue;
    }

    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      if (inList !== "ol") {
        flushList();
        bodyParts.push("<ol>");
        inList = "ol";
      }
      bodyParts.push(`<li>${renderInline(ol[1])}</li>`);
      continue;
    }

    flushList();
    bodyParts.push(`<p>${renderInline(trimmed)}</p>`);
  }

  flushList();
  flushTable();

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { font-family: "Segoe UI", Calibri, Arial, sans-serif; color: #18181b; line-height: 1.5; font-size: 11pt; max-width: 760px; margin: 0 auto; padding: 20px; }
  h1 { font-size: 20pt; margin: 0 0 6pt; color: #111827; border-bottom: 2px solid #d97706; padding-bottom: 6pt; }
  h2 { font-size: 13pt; margin: 16pt 0 6pt; color: #1f2937; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1px solid #e5e7eb; padding-bottom: 3pt; }
  h3 { font-size: 11.5pt; margin: 10pt 0 4pt; color: #111827; }
  p { margin: 4pt 0 8pt; }
  ul, ol { margin: 4pt 0 10pt 18pt; padding: 0; }
  li { margin: 3pt 0; }
  hr { border: 0; border-top: 1px solid #e5e7eb; margin: 12pt 0; }
  table { width: 100%; border-collapse: collapse; margin: 10pt 0; font-size: 10pt; }
  th, td { border: 1px solid #d1d5db; padding: 6pt 8pt; text-align: left; }
  th { background: #f3f4f6; font-weight: 600; }
  code { font-family: Consolas, monospace; background: #f3f4f6; padding: 1px 4px; border-radius: 3px; font-size: 9.5pt; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>${bodyParts.join("\n")}</body>
</html>`;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DocumentExportBar({ content, label }: { content: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const csvData = extractCsvFromMarkdown(content);
  const slug = extractDocumentTitle(content, label || "afro-ai-document");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures on restricted contexts
    }
  };

  const handleDownloadWord = () => {
    const html = markdownToCleanDocumentHtml(content, label || "Document");
    const blob = new Blob(["\ufeff", html], { type: "application/msword;charset=utf-8" });
    triggerBlobDownload(blob, `${slug}.doc`);
  };

  const handlePrintPdf = () => {
    const html = markdownToCleanDocumentHtml(content, label || "Document");
    // Use a hidden srcDoc iframe for Print/PDF (window.open with noopener returns null per browser spec).
    try {
      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.setAttribute("aria-hidden", "true");
      iframe.srcdoc = html;
      document.body.appendChild(iframe);
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          // Ignore print dialog cancellation
        } finally {
          setTimeout(() => iframe.remove(), 1500);
        }
      };
      return;
    } catch {
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      triggerBlobDownload(blob, `${slug}-print.html`);
    }
  };

  const handleDownloadCsv = () => {
    if (!csvData) return;
    const safeCsv = sanitizeCsvText(csvData);
    const blob = new Blob(["\ufeff", safeCsv], { type: "text/csv;charset=utf-8" });
    triggerBlobDownload(blob, `${slug}.csv`);
  };

  const isSlides = /\b(slides?|ppt|pptx|presentation)\b/i.test(label || "");

  return (
    <div
      className="space-y-1.5 pt-2 border-t border-[var(--chat-border)]"
      data-testid="document-export-bar"
    >
      {isSlides && (
        <p className="text-[11px] text-[var(--chat-fg-muted)]" data-testid="document-slides-note">
          Copy-ready slide outline — export as Word or Print/PDF below (native .pptx download not yet available).
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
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
      </div>
    </div>
  );
}
