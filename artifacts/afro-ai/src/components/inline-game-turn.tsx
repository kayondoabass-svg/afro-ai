import { useEffect, useMemo, useState } from "react";
import { Download, Gamepad2, Maximize2, Minimize2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hardenGameHtml, slugifyFilename } from "@shared/ui-card";

/**
 * Extract a self-contained HTML5 game document from an assistant reply.
 * Returns null if the reply does not yet include playable HTML.
 */
export function extractPlayableGameHtml(assistantContent?: string): string | null {
  if (!assistantContent) return null;
  const fenced = assistantContent.match(/```html\s*([\s\S]*?)```/i);
  if (fenced && fenced[1] && /<(?:!doctype\s+html|html|canvas|script)\b/i.test(fenced[1])) {
    return fenced[1].trim();
  }
  const rawDoc = assistantContent.match(/<!DOCTYPE\s+html[\s\S]*?<\/html>/i);
  if (rawDoc) return rawDoc[0].trim();
  const rawHtml = assistantContent.match(/<html[\s\S]*?<\/html>/i);
  if (rawHtml) return rawHtml[0].trim();
  return null;
}

function inferGameTitle(html: string, sourcePrompt: string): string {
  const titleMatch = html.match(/<title[^>]*>([^<]{2,80})<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    const clean = titleMatch[1].replace(/\s+/g, " ").trim();
    if (clean) return clean;
  }
  const trimmed = sourcePrompt.replace(/^(?:build|make|create|give)\s+(?:me\s+)?(?:a\s+|an\s+)?/i, "").trim();
  return trimmed ? trimmed.slice(0, 48) : "Playable Game";
}

export function InlineGameTurn({
  assistantContent,
  sourcePrompt,
}: {
  assistantContent?: string;
  sourcePrompt: string;
}) {
  const [restartCount, setRestartCount] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  const rawHtml = useMemo(() => extractPlayableGameHtml(assistantContent), [assistantContent]);
  const hardenedHtml = useMemo(() => (rawHtml ? hardenGameHtml(rawHtml) : null), [rawHtml]);
  const title = useMemo(
    () => (rawHtml ? inferGameTitle(rawHtml, sourcePrompt) : "Playable Game"),
    [rawHtml, sourcePrompt],
  );

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  if (!hardenedHtml) return null;

  const handleDownload = () => {
    const blob = new Blob([hardenedHtml], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = slugifyFilename(title, "html");
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const renderHeader = (isModal: boolean) => (
    <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--chat-border)] bg-[var(--chat-surface-elevated)]">
      <div className="flex items-center gap-2 min-w-0">
        <Gamepad2 className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        <span className="font-semibold text-xs text-[var(--chat-fg)] truncate">{title}</span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setRestartCount((n) => n + 1)}
          className="h-7 px-2 text-[11px] text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)] gap-1"
          data-testid="button-inline-game-restart"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Restart</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleDownload}
          className="h-7 px-2 text-[11px] text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)] gap-1"
          data-testid="button-inline-game-download"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">HTML</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setFullscreen((v) => !v)}
          className="h-7 px-2 text-[11px] text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)] gap-1"
          aria-label={isModal ? "Exit fullscreen" : "Fullscreen game"}
          data-testid="button-inline-game-fullscreen"
        >
          {isModal ? <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" /> : <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />}
          <span className="hidden sm:inline">{isModal ? "Close" : "Expand"}</span>
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <div
        className="rounded-xl overflow-hidden border border-[var(--chat-border)] bg-[var(--chat-surface)] shadow-sm"
        data-testid="inline-card-game"
      >
        {renderHeader(false)}
        <iframe
          key={`inline-game-${restartCount}`}
          title={title}
          sandbox="allow-scripts"
          srcDoc={hardenedHtml}
          className="w-full h-[380px] sm:h-[420px] border-0 bg-[#070709] block"
          data-testid="iframe-inline-game"
        />
      </div>

      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm p-2 sm:p-5"
          data-testid="modal-inline-game-fullscreen"
        >
          <div className="flex-1 flex flex-col rounded-xl overflow-hidden border border-[var(--chat-border)] bg-[var(--chat-surface)] shadow-2xl">
            {renderHeader(true)}
            <iframe
              key={`modal-game-${restartCount}`}
              title={`${title} (Fullscreen)`}
              sandbox="allow-scripts"
              srcDoc={hardenedHtml}
              className="w-full flex-1 border-0 bg-[#070709] block"
            />
          </div>
        </div>
      )}
    </>
  );
}
