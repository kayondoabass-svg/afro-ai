import { useEffect, useRef, useState } from "react";
import { Check, Clock, Copy, Download, Loader2, Pencil, RotateCcw, Share2, X } from "lucide-react";
import type { MediaAspectRatio, UiCardStatus } from "@shared/ui-card";
import { MediaDownloadLink } from "./media-download-link";
import "./smooth-media.css";

const ASPECT_CLASS: Record<MediaAspectRatio, string> = {
  "16:9": "aspect-video",
  "4:3": "aspect-[4/3]",
  "1:1": "aspect-square max-w-[360px]",
  "3:4": "aspect-[3/4] max-w-[320px]",
  "9:16": "aspect-[9/16] max-w-[260px]",
};

function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}:${crypto.randomUUID()}`;
  }
  return `${prefix}:${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface InlineMediaTurnProps {
  jobId: string;
  conversationId?: number | null;
  initialStatus?: UiCardStatus;
  aspectRatio?: MediaAspectRatio;
  altText?: string;
  onStatusChange?: (status: UiCardStatus, error?: string | null) => void;
  onEditCreated?: (nextJob: { jobId: string; aspectRatio: MediaAspectRatio; prompt: string }) => void;
  onRetry?: () => void;
}

export function InlineMediaTurn({
  jobId,
  conversationId,
  initialStatus = "queued",
  aspectRatio = "1:1",
  altText = "Generated image",
  onStatusChange,
  onEditCreated,
  onRetry,
}: InlineMediaTurnProps) {
  const [status, setStatus] = useState<UiCardStatus>(initialStatus);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [decoded, setDecoded] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editText, setEditText] = useState("");
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const editIdempRef = useRef<string>(makeIdempotencyKey(`edit:${jobId}`));

  const isDone = status === "succeeded" || status === "completed";
  const assetUrl = `/api/media/jobs/${encodeURIComponent(jobId)}/asset`;

  useEffect(() => {
    setStatus(initialStatus);
    setErrorMsg(null);
    setDecoded(false);
    editIdempRef.current = makeIdempotencyKey(`edit:${jobId}`);
  }, [jobId, initialStatus]);

  useEffect(() => {
    if (isDone || status === "failed" || status === "cancelled" || status === "expired") return;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(`/api/media/jobs/${encodeURIComponent(jobId)}`, {
          credentials: "include",
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (!active) return;
        const nextStatus = (data?.status || "queued") as UiCardStatus;
        if (nextStatus !== status) {
          setStatus(nextStatus);
          setErrorMsg(data?.error || null);
          onStatusChange?.(nextStatus, data?.error || null);
        }
      } catch {
        // Keep polling across transient mobile blips
      }
    };
    const timer = window.setInterval(() => void poll(), 1800);
    void poll();
    return () => {
      active = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, status]);

  useEffect(() => {
    if (!isDone) return;
    let active = true;
    const img = new Image();
    img.src = assetUrl;
    const reveal = () => {
      if (active) setDecoded(true);
    };
    if (typeof img.decode === "function") {
      img.decode().then(reveal).catch(reveal);
    } else {
      img.onload = reveal;
      img.onerror = reveal;
    }
    return () => {
      active = false;
    };
  }, [assetUrl, isDone]);

  const handleCopy = async () => {
    try {
      const resp = await fetch(assetUrl, { credentials: "include" });
      const blob = await resp.blob();
      if ("ClipboardItem" in window && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
      } else {
        await navigator.clipboard.writeText(window.location.origin + assetUrl);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore restricted clipboard contexts
    }
  };

  const handleShare = async () => {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title: altText, url: window.location.origin + assetUrl });
      } else {
        await handleCopy();
      }
    } catch {
      // User cancelled share sheet
    }
  };

  const handleEditSubmit = async () => {
    const instruction = editText.trim();
    if (instruction.length < 2) {
      setEditError("Describe what you would like to change.");
      return;
    }
    setEditing(true);
    setEditError(null);
    try {
      const res = await fetch(`/api/media/jobs/${encodeURIComponent(jobId)}/edit`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": editIdempRef.current,
        },
        body: JSON.stringify({
          instruction,
          conversationId: conversationId ?? undefined,
          idempotencyKey: editIdempRef.current,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error || body?.message || `Edit failed (${res.status})`);
      }
      setEditOpen(false);
      setEditText("");
      editIdempRef.current = makeIdempotencyKey(`edit:${body.id}`);
      onEditCreated?.({
        jobId: String(body.id),
        aspectRatio: (body.aspectRatio || aspectRatio) as MediaAspectRatio,
        prompt: instruction,
      });
    } catch (e: any) {
      setEditError(e?.message || "Could not edit that image right now.");
    } finally {
      setEditing(false);
    }
  };

  if (status === "expired") {
    return (
      <div
        className="rounded-2xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3.5 text-xs text-[var(--chat-fg-muted)] flex items-center justify-between gap-3"
        data-testid="inline-card-image-expired"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Clock className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
          <span>This download expired after 72 hours.</span>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="shrink-0 inline-flex items-center gap-1 rounded-full border border-[var(--chat-border)] bg-[var(--chat-surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--chat-fg)] hover:border-[var(--chat-gold)]"
            data-testid="button-inline-image-retry"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Generate new</span>
          </button>
        )}
      </div>
    );
  }

  if (status === "failed" || status === "cancelled") {
    return (
      <div
        className="rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200 flex items-center justify-between gap-3"
        role="alert"
        data-testid="inline-card-error"
      >
        <span>{errorMsg || "Could not create that image right now."}</span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="shrink-0 inline-flex items-center gap-1 rounded-full border border-red-400/40 px-2.5 py-1 text-[11px] font-medium text-red-100 hover:bg-red-500/20"
            data-testid="button-inline-image-retry"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  const ratioClass = ASPECT_CLASS[aspectRatio] || ASPECT_CLASS["1:1"];

  return (
    <div className="space-y-2 max-w-[420px]" data-testid={isDone ? "inline-card-image-ready" : "inline-card-image-loading"}>
      {!isDone && (
        <div className="flex items-center gap-2 text-xs text-[var(--chat-fg-muted)]">
          <Loader2 className="w-3.5 h-3.5 text-[var(--chat-gold)] animate-spin shrink-0" aria-hidden="true" />
          <span>Creating your image…</span>
        </div>
      )}

      <div className={`relative w-full ${ratioClass} rounded-2xl overflow-hidden bg-[var(--chat-surface-elevated)]`}>
        {(!isDone || !decoded) && (
          <div className="absolute inset-0 afro-media-shimmer" aria-hidden="true" />
        )}

        {isDone && (
          <img
            src={assetUrl}
            alt={altText}
            data-ready={decoded ? "true" : "false"}
            onError={() => setStatus("expired")}
            className="afro-media-img h-full w-full object-cover"
            data-testid="inline-card-image-preview"
          />
        )}

        {isDone && (
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEditOpen((v) => !v)}
              aria-label="Edit image"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-md border border-white/15 hover:bg-black/80 transition-colors"
              data-testid="button-inline-image-edit-toggle"
            >
              {editOpen ? <X className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
            </button>
          </div>
        )}
      </div>

      {isDone && editOpen && (
        <div className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-2.5 space-y-2" data-testid="inline-image-edit-panel">
          {editError && (
            <p role="alert" className="text-[11px] text-red-300" data-testid="inline-card-error">
              {editError}
            </p>
          )}
          <div className="flex gap-1.5">
            <input
              type="text"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleEditSubmit(); }}
              placeholder="e.g. Make the lighting warmer and add snow outside"
              className="flex-1 min-w-0 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
              data-testid="input-inline-image-edit"
            />
            <button
              type="button"
              disabled={editing}
              onClick={() => void handleEditSubmit()}
              className="shrink-0 rounded-lg bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] px-3 py-1.5 text-xs font-medium text-[var(--chat-gold-fg)] disabled:opacity-50"
              data-testid="button-inline-image-edit-submit"
            >
              {editing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Edit"}
            </button>
          </div>
        </div>
      )}

      {isDone && (
        <div className="flex items-center gap-1 pt-0.5 text-[var(--chat-fg-muted)]">
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy image"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--chat-surface-elevated)] hover:text-[var(--chat-fg)] transition-colors"
            data-testid="button-inline-image-copy"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
          </button>
          <MediaDownloadLink
            href={`${assetUrl}?download=1`}
            previewUrl={assetUrl}
            fetchUrl={`${assetUrl}?download=1`}
            filename={`afro-ai-${jobId.slice(0, 8)}.png`}
            aria-label="Download image"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--chat-surface-elevated)] hover:text-[var(--chat-fg)] transition-colors"
            data-testid="button-inline-image-download"
          >
            <Download className="w-4 h-4" />
          </MediaDownloadLink>
          <button
            type="button"
            onClick={() => void handleShare()}
            aria-label="Share image"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--chat-surface-elevated)] hover:text-[var(--chat-fg)] transition-colors"
            data-testid="button-inline-image-share"
          >
            <Share2 className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
