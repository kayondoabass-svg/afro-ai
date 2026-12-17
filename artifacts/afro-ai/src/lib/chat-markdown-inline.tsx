import React, { useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";

/** Allows only safe relative (/...) and http(s) URLs. Blocks javascript:, data:, etc. */
export function sanitizeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

// No regex lookbehinds — safe on older iOS/Android mobile WebViews.
const INLINE_TOKEN_RE =
  /(`[^`\n]+`|\[[^\]]+\]\([^)\s]+\)|\*\*[^\s*](?:[^*\n]*[^\s*])?\*\*|\*[^\s*](?:[^*\n]*[^\s*])?\*|(?:^|\s)_[^\s_](?:[^_\n]*[^\s_])?_(?=\s|$|[.,;:!?])|https?:\/\/[^\s<>()]+)/g;

export function renderSafeInlineMarkdown(
  text: string,
  options?: { codeClassName?: string; strongClassName?: string; emClassName?: string; linkClassName?: string },
  depth = 0,
): React.ReactNode[] {
  if (depth > 2) return [text];
  const codeClass =
    options?.codeClassName ||
    "inline px-1.5 py-0.5 rounded bg-black/15 dark:bg-white/10 font-mono text-[0.85em]";
  const strongClass = options?.strongClassName || "font-semibold";
  const emClass = options?.emClassName || "italic";
  const linkClass =
    options?.linkClassName ||
    "underline underline-offset-2 font-medium break-all hover:opacity-80";

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const re = new RegExp(INLINE_TOKEN_RE.source, "g");

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${depth}-${match.index}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={key} className={codeClass}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("[")) {
      const mdMatch = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const safeHref = mdMatch ? sanitizeHref(mdMatch[2]) : null;
      if (mdMatch && safeHref) {
        const isInternal = safeHref.startsWith("/");
        nodes.push(
          <a
            key={key}
            href={safeHref}
            target={isInternal ? undefined : "_blank"}
            rel={isInternal ? undefined : "noopener noreferrer"}
            className={linkClass}
          >
            {renderSafeInlineMarkdown(mdMatch[1], options, depth + 1)}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key} className={strongClass}>
          {renderSafeInlineMarkdown(token.slice(2, -2), options, depth + 1)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key} className={emClass}>
          {renderSafeInlineMarkdown(token.slice(1, -1), options, depth + 1)}
        </em>,
      );
    } else if (/^\s?_/.test(token) && token.endsWith("_")) {
      const leadingSpace = token.startsWith(" ") ? " " : "";
      const inner = token.slice(leadingSpace.length + 1, -1);
      nodes.push(
        <React.Fragment key={key}>
          {leadingSpace}
          <em className={emClass}>{renderSafeInlineMarkdown(inner, options, depth + 1)}</em>
        </React.Fragment>,
      );
    } else {
      const trailingMatch = token.match(/([.,;:!?'")]+)$/);
      const trailing = trailingMatch ? trailingMatch[1] : "";
      const cleanUrl = trailing ? token.slice(0, -trailing.length) : token;
      const safeHref = sanitizeHref(cleanUrl);
      if (safeHref) {
        nodes.push(
          <React.Fragment key={key}>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
            >
              {cleanUrl}
            </a>
            {trailing}
          </React.Fragment>,
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const EXPLICIT_SINGLE_FILE_EDIT_RE =
  /\b(?:edit|rewrite|replace|patch|modify|update|refactor|save)\s+(?:this|the\s+selected|the\s+open)\s+file\b/i;

export function resolveProjectRequest(
  projectMode: boolean,
  openedFilePath: string | undefined,
  text: string,
): { allowed: boolean; projectMode: boolean; selectedFilePath?: string; hint?: string } {
  if (!projectMode) return { allowed: true, projectMode: false };
  if (openedFilePath && openedFilePath.trim()) {
    return { allowed: true, projectMode: true, selectedFilePath: openedFilePath };
  }
  if (EXPLICIT_SINGLE_FILE_EDIT_RE.test(text)) {
    return {
      allowed: false,
      projectMode: true,
      hint: "Open the file you want to edit first, then resend your request.",
    };
  }
  return { allowed: true, projectMode: false };
}

export function ReplyFeedbackButtons({
  conversationId,
  messageId,
}: {
  conversationId: number | null;
  messageId?: number;
}) {
  const [choice, setChoice] = useState<"up" | "down" | null>(null);
  const [showReason, setShowReason] = useState(false);
  const [reason, setReason] = useState("");
  const [submitted, setSubmitted] = useState(false);

  if (!conversationId) return null;

  const submitFeedback = async (rating: "up" | "down", note?: string) => {
    setChoice(rating);
    setSubmitted(true);
    setShowReason(false);
    try {
      await fetch(`/api/conversations/${conversationId}/feedback`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating,
          ...(messageId ? { messageId } : {}),
          ...(note?.trim() ? { reason: note.trim().slice(0, 500) } : {}),
        }),
      });
    } catch {
      // Non-fatal UI feedback action
    }
  };

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
      <button
        type="button"
        aria-label="Helpful reply"
        aria-pressed={choice === "up"}
        onClick={() => void submitFeedback("up")}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-zinc-800/60 hover:text-zinc-200 ${choice === "up" ? "text-emerald-400 font-medium" : ""}`}
      >
        <ThumbsUp className="h-3 w-3" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Not helpful reply"
        aria-pressed={choice === "down"}
        onClick={() => {
          setChoice("down");
          setShowReason(true);
          setSubmitted(false);
        }}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-zinc-800/60 hover:text-zinc-200 ${choice === "down" ? "text-rose-400 font-medium" : ""}`}
      >
        <ThumbsDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {showReason && (
        <form
          className="inline-flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            void submitFeedback("down", reason);
          }}
        >
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What was missing? (optional)"
            aria-label="Feedback reason"
            className="h-6 rounded border border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/60"
          />
          <button
            type="submit"
            className="h-6 rounded bg-zinc-800 px-2 text-[11px] text-zinc-200 hover:bg-zinc-700"
          >
            Send
          </button>
        </form>
      )}
      {submitted && !showReason && <span className="text-zinc-400">Thanks for the feedback.</span>}
    </div>
  );
}
