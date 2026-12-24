import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft, Loader2, Share } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

// iOS (especially the installed app) replaces the whole screen with a file page
// for downloads, with no way back. iPadOS reports itself as a touch "MacIntel".
export function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export interface MediaDownloadLinkProps {
  href: string;
  /** Source shown in the iOS viewer. */
  previewUrl: string;
  /** Same-origin URL used to read the bytes for the iOS share sheet. */
  fetchUrl: string;
  filename: string;
  kind?: "image" | "video";
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
  "data-testid"?: string;
}

export function MediaDownloadLink({ href, previewUrl, fetchUrl, filename, kind = "image", children, ...linkProps }: MediaDownloadLinkProps) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Read the file before Save is tapped: iOS only opens the share sheet
  // directly from a tap, not after a slow network request.
  useEffect(() => {
    if (!open) return;
    let active = true;
    setFile(null);
    setFailed(false);
    fetch(fetchUrl, { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        const blob = await response.blob();
        const type = blob.type || (kind === "video" ? "video/mp4" : "image/png");
        if (active) setFile(new File([blob], filename, { type }));
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [open, fetchUrl, filename, kind, attempt]);

  const handleClick = (event: MouseEvent) => {
    if (!isIos()) return;
    event.preventDefault();
    setOpen(true);
  };

  const canShare = !!file && typeof navigator.share === "function"
    && (!navigator.canShare || navigator.canShare({ files: [file] }));

  const save = () => {
    if (!file) return;
    // Rejects when the person closes the share sheet; the viewer stays open.
    navigator.share({ files: [file] }).catch(() => {});
  };

  return (
    <>
      <a {...linkProps} href={href} download={filename} onClick={handleClick}>{children}</a>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[100dvh] w-full max-w-none flex-col gap-3 rounded-none border-0 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:max-w-none">
          <button type="button" onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center gap-2 self-start rounded-md border px-3 text-sm font-medium" data-testid="button-media-back">
            <ArrowLeft className="h-4 w-4" />Back to chat
          </button>
          <DialogTitle className="sr-only">Save your {kind}</DialogTitle>
          <div className="flex min-h-0 flex-1 items-center justify-center">
            {kind === "video"
              ? <video src={previewUrl} controls playsInline className="max-h-full max-w-full rounded-lg" />
              : <img src={previewUrl} alt="Generated image" className="max-h-full max-w-full rounded-lg object-contain" />}
          </div>
          <DialogDescription className="text-center text-xs">
            {failed ? `We could not prepare this ${kind}. Check your connection and try again.`
              : kind === "image" ? "Tap Save, or touch and hold the image."
              : "Tap Save to keep this video."}
          </DialogDescription>
          {failed
            ? <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-11 rounded-md border text-sm font-medium">Try again</button>
            : <button type="button" onClick={save} disabled={!canShare} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50" data-testid="button-media-save">
                {file ? <Share className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
                {file ? `Save ${kind}` : "Preparing…"}
              </button>}
        </DialogContent>
      </Dialog>
    </>
  );
}
