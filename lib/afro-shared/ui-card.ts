export type UiCardKind =
  | "image"
  | "video"
  | "document"
  | "game"
  | "analytics"
  | "forms"
  | "domain"
  | "billing"
  | "seo"
  | "pwa"
  | "ussd"
  | "chatbot";

export type UiCardStatus =
  | "queued"
  | "running"
  | "completed"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "unavailable"
  | "expired";

export type MediaAspectRatio = "16:9" | "4:3" | "1:1" | "3:4" | "9:16";
export type DocumentFormat = "slides" | "markdown" | "report" | "letter" | "csv";

export interface ImageCardPayload {
  kind: "image";
  jobId: string;
  aspectRatio: MediaAspectRatio;
  altText: string;
  parentJobId?: string | null;
}

export interface VideoCardPayload {
  kind: "video";
  jobId: string | null;
  aspectRatio: "16:9" | "9:16" | "1:1";
  altText: string;
  durationSec?: number | null;
  fallbackPrompt?: string | null;
  unavailableReason?: string | null;
}

export interface DocumentSlide {
  title: string;
  bullets: string[];
  speakerNote?: string;
}

export interface DocumentCardPayload {
  kind: "document";
  title: string;
  format: DocumentFormat;
  content: string;
  slides?: DocumentSlide[];
  exportFormats: Array<"copy" | "md" | "print-pdf" | "doc" | "csv">;
  note?: string;
}

export interface GameCardPayload {
  kind: "game";
  title: string;
  controlsHint: string;
  html: string;
  aspectRatio: "4:3" | "16:9" | "3:4" | "1:1";
}

export type UiCardPayload =
  | ImageCardPayload
  | VideoCardPayload
  | DocumentCardPayload
  | GameCardPayload;

export interface UiCardEvent {
  cardId: string;
  kind: UiCardKind;
  status: UiCardStatus;
  error?: string | null;
  payload: UiCardPayload;
  createdAt?: string;
}

/** Escape HTML before building safe export/print views. */
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on a single CSV cell. */
export function safeCsvCell(value: string): string {
  const raw = value ?? "";
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * RFC 4180 quoted-field CSV parser that preserves commas and escaped quotes
 * inside quoted cells (e.g. "Kampala, Uganda") before re-serializing with safeCsvCell.
 */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (csvText[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

/** Parse and re-serialize CSV with formula-injection protection while preserving quoted commas. */
export function sanitizeCsvText(csvText: string): string {
  return parseCsvRows(csvText)
    .map((row) => row.map((cell) => safeCsvCell(cell)).join(","))
    .join("\n");
}

/**
 * Inject a strict CSP inside generated game srcDoc so inline Canvas/CSS/WebAudio works
 * while blocking outbound fetches, beacons, and unauthorized asset requests.
 */
export function hardenGameHtml(rawHtml: string): string {
  const csp =
    `<meta http-equiv="Content-Security-Policy" ` +
    `content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:;">`;
  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${csp}`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">${csp}</head><body>${rawHtml}</body></html>`;
}

export function slugifyFilename(title: string, ext: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "afro-ai-file"}.${ext}`;
}

/**
 * Distinguish standalone playable game requests ("build me a snake game") from
 * website-embedded game requests ("add a game to my website"), which stay in the
 * normal website builder lane.
 */
export function isStandaloneGameRequest(prompt: string): boolean {
  const text = (prompt || "").trim().toLowerCase();
  if (!text) return false;
  if (/\b(?:to|on|into|for)\s+(?:my|our|the)\s+(?:website|site|landing page|homepage|web app|store|shop)\b/.test(text)) {
    return false;
  }
  return /\b(?:build|create|make|generate|play)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:mini\s+|arcade\s+|html5\s+|browser\s+|2d\s+|simple\s+|fun\s+)?(?:[a-z0-9-]+\s+){0,2}game\b/.test(text);
}
