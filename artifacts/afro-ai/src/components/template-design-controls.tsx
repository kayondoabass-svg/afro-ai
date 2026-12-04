import { designPresets, designStyles, heroLayoutIds, galleryLayoutIds, contactLayoutIds, designStyleIds } from "@shared/site-harness/designs";
import { palettes, type SiteManifest } from "@shared/site-harness/catalog";
import { Check } from "lucide-react";

type Props = { manifest: SiteManifest; onChange: (patch: Partial<SiteManifest>) => void };

const heroNames: Record<typeof heroLayoutIds[number], string> = {
  text: "Text-led editorial", split: "Split story with image", centered: "Centered welcome", poster: "Image-led poster",
};
const featureNames: Record<SiteManifest["featureLayout"], string> = {
  cards: "Cards", list: "Two-column list", grid: "Compact grid", bento: "Bento highlights", editorial: "Numbered editorial rows",
};
const galleryNames: Record<typeof galleryLayoutIds[number], string> = { grid: "Even grid", mosaic: "Mosaic with lead photo", strip: "Scrolling strip" };
const contactNames: Record<typeof contactLayoutIds[number], string> = { stacked: "Stacked", split: "Split with form panel", banner: "Colour banner" };
const footerNames: Record<SiteManifest["footer"], string> = { simple: "Simple line", columns: "Columns with links", statement: "Large name statement" };

/** Small structural sketch so presets read as layouts, not swatches. */
function Sketch({ hero, accent, bg, surface }: { hero: string; accent: string; bg: string; surface: string }) {
  return (
    <svg viewBox="0 0 60 40" className="h-10 w-[60px] shrink-0 rounded-sm border" aria-hidden="true" style={{ background: bg }}>
      {hero === "split" && <><rect x="5" y="8" width="24" height="3" fill={accent} /><rect x="5" y="14" width="18" height="2" fill={surface} /><rect x="34" y="6" width="21" height="28" rx="2" fill={surface} /></>}
      {hero === "centered" && <><rect x="15" y="7" width="30" height="3" fill={accent} /><rect x="20" y="13" width="20" height="2" fill={surface} /><rect x="6" y="21" width="48" height="14" fill={surface} /></>}
      {hero === "poster" && <><rect x="3" y="3" width="54" height="34" rx="2" fill={accent} /><rect x="8" y="24" width="30" height="4" fill={bg} /></>}
      {hero === "text" && <><rect x="5" y="9" width="40" height="5" fill={accent} /><rect x="5" y="18" width="30" height="2" fill={surface} /><rect x="5" y="23" width="26" height="2" fill={surface} /></>}
    </svg>
  );
}

function Select<T extends string>({ label, value, options, names, onChange, testid, legacy }: {
  label: string; value: T | undefined; options: readonly T[]; names: Record<T, string>; onChange: (v: T) => void; testid: string; legacy?: string;
}) {
  const id = `ctl-${testid}`;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</label>
      <select id={id} data-testid={testid} value={value ?? ""} onChange={e => e.target.value && onChange(e.target.value as T)}
        className="h-9 w-full rounded-md border bg-background px-2 text-sm transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {value === undefined && <option value="">{legacy ?? "Original"}</option>}
        {options.map(o => <option key={o} value={o}>{names[o]}</option>)}
      </select>
    </div>
  );
}

export function TemplateDesignControls({ manifest: m, onChange }: Props) {
  const isLegacy = !m.designStyle && !m.heroLayout && !m.galleryLayout && !m.contactLayout && m.featureLayout !== "bento" && m.featureLayout !== "editorial" && m.footer !== "statement";
  const active = designPresets.find(p => !m.accent && (Object.keys(p.settings) as (keyof typeof p.settings)[]).every(k => m[k] === p.settings[k]));
  const status = isLegacy ? "Original layout. Nothing changes until you choose a design." : active ? `Using the ${active.label} design.` : "Custom combination.";
  const styleNames = Object.fromEntries(designStyleIds.map(id => [id, designStyles[id].label])) as Record<typeof designStyleIds[number], string>;

  return (
    <section aria-labelledby="design-heading" className="space-y-4">
      <div>
        <h3 id="design-heading" className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Design</h3>
        <p className="text-xs text-muted-foreground mt-1" data-testid="text-design-status" aria-live="polite">{status}</p>
      </div>
      <div className="grid gap-2" role="group" aria-label="Design presets">
        {designPresets.map(p => {
          const pal = palettes[p.settings.palette], on = active?.id === p.id;
          return (
            <button key={p.id} type="button" aria-pressed={on} data-testid={`button-design-${p.id}`}
              onClick={() => onChange({ ...p.settings, accent: undefined })}
              className={`group flex items-center gap-3 rounded-md border p-2 text-left transition-[border-color,background-color] duration-150 hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-primary bg-primary/10" : ""}`}>
              <Sketch hero={p.settings.heroLayout} accent={pal.accent} bg={pal.background} surface={pal.surface} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{p.label}</span>
                <span className="block text-xs text-muted-foreground leading-snug">{p.description}</span>
              </span>
              {on && <Check className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">Designs change layout and style only. Your text, images, form and sections stay as they are.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Visual style" value={m.designStyle} options={designStyleIds} names={styleNames} onChange={v => onChange({ designStyle: v })} testid="select-design-style" />
        <Select label="Introduction" value={m.heroLayout} options={heroLayoutIds} names={heroNames} onChange={v => onChange({ heroLayout: v })} testid="select-hero-layout" legacy="Original (text-led)" />
        <Select label="Highlights" value={m.featureLayout} options={["cards", "list", "grid", "bento", "editorial"] as const} names={featureNames} onChange={v => onChange({ featureLayout: v })} testid="select-feature-layout" />
        <Select label="Gallery" value={m.galleryLayout} options={galleryLayoutIds} names={galleryNames} onChange={v => onChange({ galleryLayout: v })} testid="select-gallery-layout" legacy="Original (grid)" />
        <Select label="Contact" value={m.contactLayout} options={contactLayoutIds} names={contactNames} onChange={v => onChange({ contactLayout: v })} testid="select-contact-layout" legacy="Original (stacked)" />
        <Select label="Footer" value={m.footer} options={["simple", "columns", "statement"] as const} names={footerNames} onChange={v => onChange({ footer: v })} testid="select-footer-layout" />
      </div>
    </section>
  );
}
