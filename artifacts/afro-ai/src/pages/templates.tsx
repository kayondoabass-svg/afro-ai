import { Link, useLocation } from "wouter";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { starters, createStarter } from "@shared/site-harness/catalog";
import { renderSite } from "@shared/site-harness/render";
import { useLanguage } from "@/hooks/use-language";
import { ArrowRight, LayoutTemplate, PlugZap, ShieldCheck } from "lucide-react";

type Starter = (typeof starters)[number];
const CATEGORIES = ["Business", "E-Commerce", "Portfolio", "Community", "Events"] as const;
const slug = (s: string) => s.toLowerCase().replace(/\s+/g, "-");

const htmlCache = new Map<string, string>();
function starterHtml(s: Starter): string {
  let html = htmlCache.get(s.id);
  if (!html) {
    try { html = renderSite(createStarter(s.id, s.title), {}); } catch { html = ""; }
    htmlCache.set(s.id, html);
  }
  return html;
}

/** Static, sandboxed render of the real starter. Only mounted once visible. */
function StarterPreview({ starter, tall }: { starter: Starter; tall?: boolean }) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!!tall);
  useEffect(() => {
    if (visible || !ref.current || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVisible(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [visible]);
  const html = visible ? starterHtml(starter) : "";
  if (tall) {
    return html
      ? <iframe title={`${starter.title} preview`} sandbox="" srcDoc={html} className="w-full h-[60dvh] rounded-md border bg-card" data-testid={`iframe-template-preview-${starter.id}`} />
      : <p className="text-sm text-muted-foreground">{t("tpls.previewUnavailable")}</p>;
  }
  return (
    <div ref={ref} aria-hidden className="relative h-40 overflow-hidden rounded-t-[inherit] border-b bg-muted/40">
      {html && (
        <iframe title="" tabIndex={-1} sandbox="" srcDoc={html} loading="lazy"
          className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
          style={{ width: "1200px", height: "800px", transform: "scale(0.3)" }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-card/70 via-transparent to-transparent" />
    </div>
  );
}

/** `embedded` renders the library inside the bare /template-builder route (no link back to the editor). */
export default function TemplatesPage() {
  return <TemplateLibrary />;
}

export function TemplateLibrary({ embedded = false, onImportDraft }: { embedded?: boolean; onImportDraft?: (file: File) => void } = {}) {
  const [preview, setPreview] = useState<Starter | null>(null);
  const [, navigate] = useLocation();
  const { t } = useLanguage();
  const grouped = useMemo(() => CATEGORIES.map(name => ({ name, items: starters.filter(s => s.category === name) })), []);

  const use = (s: Starter) => navigate(`/template-builder?starter=${encodeURIComponent(s.id)}`);

  return (
    <div className="flex-1 overflow-auto min-h-0">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-10">
        <header className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end border-b pb-6">
          <div className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-primary flex items-center gap-2">
              <LayoutTemplate className="w-3.5 h-3.5" /> {t("tpls.eyebrow")}
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight" data-testid="text-templates-heading">Templates</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              {t("tpls.intro")}
            </p>
            <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="text-templates-no-ai">
              <ShieldCheck className="w-3.5 h-3.5 text-primary" /> {t("tpls.noAi")}
            </p>
          </div>
          {onImportDraft ? (
            <label className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
              Restore a draft
              <input type="file" accept="application/json,.json" className="sr-only" data-testid="input-import-draft"
                onChange={e => { const file = e.target.files?.[0]; if (file) onImportDraft(file); e.target.value = ""; }} />
            </label>
          ) : !embedded && (
            <Button variant="outline" asChild>
              <Link href="/my-apps" data-testid="link-my-projects">My projects <ArrowRight className="w-4 h-4 ml-1" /></Link>
            </Button>
          )}
        </header>

        {grouped.map(cat => (
          <section key={cat.name} className="space-y-4" aria-labelledby={`cat-${slug(cat.name)}`}>
            <div className="flex items-baseline gap-3">
              <h2 id={`cat-${slug(cat.name)}`} className="text-lg font-semibold" data-testid={`text-category-${cat.name.toLowerCase()}`}>{cat.name}</h2>
              <Badge variant="secondary">{cat.items.length}</Badge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {cat.items.map(s => {
                const k = slug(s.title);
                return (
                  <article key={s.id} className="group rounded-lg border bg-card overflow-hidden flex flex-col transition-[border-color,transform] duration-200 hover:border-primary/60 motion-safe:hover:-translate-y-0.5 focus-within:border-primary/60" data-testid={`card-template-${k}`}>
                    <StarterPreview starter={s} />
                    <div className="p-4 flex flex-col gap-3 flex-1">
                      <div>
                        <h3 className="font-semibold text-sm" data-testid={`text-template-title-${k}`}>{s.title}</h3>
                        <p className="text-xs text-muted-foreground mt-1">{s.summary}</p>
                      </div>
                      <p className="text-[11px] text-muted-foreground flex gap-1.5 items-start border-t pt-2 mt-auto" data-testid={`text-template-integration-${k}`}>
                        <PlugZap className="w-3.5 h-3.5 shrink-0 mt-px text-primary" /> {t("tpl.notIncluded", { text: s.integration })}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <Button size="sm" variant="outline" onClick={() => setPreview(s)} data-testid={`button-preview-template-${k}`}>{t("tpls.view")}</Button>
                        <Button size="sm" className="gap-1" onClick={() => use(s)} data-testid={`button-use-template-${k}`}>
                          {t("tpls.use")} <ArrowRight className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <Dialog open={preview !== null} onOpenChange={open => { if (!open) setPreview(null); }}>
        <DialogContent className="max-w-4xl w-[calc(100vw-2rem)]">
          <DialogHeader>
            <DialogTitle>{t("tpls.dialogTitle", { title: preview?.title ?? "" })}</DialogTitle>
            <DialogDescription>{t("tpls.dialogDesc")}</DialogDescription>
          </DialogHeader>
          {preview && (
            <>
              <StarterPreview starter={preview} tall />
              <p className="text-xs text-muted-foreground flex gap-1.5" data-testid="text-preview-integration">
                <PlugZap className="w-3.5 h-3.5 shrink-0 text-primary" /> {t("tpl.notIncluded", { text: preview.integration })}
              </p>
              <DialogFooter className="gap-2 sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">You can ask for optional AI suggestions later, inside the editor, on this same project.</p>
                <Button onClick={() => use(preview)} className="gap-1" data-testid="button-use-template-dialog">{t("tpls.use")} <ArrowRight className="w-3.5 h-3.5" /></Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
