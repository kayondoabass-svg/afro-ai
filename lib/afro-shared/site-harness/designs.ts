/** Curated values only. Customer documents cannot inject CSS or font URLs. */
export const designStyleIds = ["classic", "bold", "luxury", "organic", "minimal"] as const;
export const heroLayoutIds = ["text", "split", "centered", "poster"] as const;
export const galleryLayoutIds = ["grid", "mosaic", "strip"] as const;
export const contactLayoutIds = ["stacked", "split", "banner"] as const;

export type DesignSettings = {
  designStyle: typeof designStyleIds[number];
  heroLayout: typeof heroLayoutIds[number];
  galleryLayout: typeof galleryLayoutIds[number];
  contactLayout: typeof contactLayoutIds[number];
  palette: "forest" | "ocean" | "plum" | "sand" | "midnight";
  font: "system" | "serif" | "inter";
  header: "minimal" | "centered" | "action";
  footer: "simple" | "columns" | "statement";
  featureLayout: "cards" | "list" | "grid" | "bento" | "editorial";
};

// These tokens are internal code, never free-form CSS from a manifest.
export const designStyles = {
  classic: { label: "Editorial", description: "Quiet typography and crisp, ruled details.", radius: "2px", borderWidth: "1px", shadow: "none", headingFont: "Georgia,serif" },
  bold: { label: "Bold studio", description: "Strong outlines, offset shadows and confident scale.", radius: "0px", borderWidth: "2px", shadow: "5px 5px 0 var(--site-text)", headingFont: "inherit" },
  luxury: { label: "Evening", description: "Elegant headings, fine borders and generous spacing.", radius: "4px", borderWidth: "1px", shadow: "0 16px 40px #00000018", headingFont: "Georgia,serif" },
  organic: { label: "Natural", description: "Soft shapes and warm, welcoming surfaces.", radius: "26px", borderWidth: "0px", shadow: "0 8px 24px #00000008", headingFont: "inherit" },
  minimal: { label: "Clean", description: "Precise spacing, light surfaces and restrained detail.", radius: "12px", borderWidth: "1px", shadow: "0 4px 20px #00000008", headingFont: "inherit" },
} as const;

export const designPresets = [
  { id: "editorial", label: "Editorial", description: "A story-led design with a generous split introduction.",
    settings: { designStyle: "classic", heroLayout: "split", galleryLayout: "mosaic", contactLayout: "split", palette: "sand", font: "system", header: "minimal", footer: "columns", featureLayout: "editorial" } },
  { id: "bold-studio", label: "Bold studio", description: "A striking poster introduction and varied feature sizes.",
    settings: { designStyle: "bold", heroLayout: "poster", galleryLayout: "strip", contactLayout: "banner", palette: "plum", font: "system", header: "action", footer: "statement", featureLayout: "bento" } },
  { id: "evening", label: "Evening", description: "An elegant centered introduction with dark tones.",
    settings: { designStyle: "luxury", heroLayout: "centered", galleryLayout: "mosaic", contactLayout: "split", palette: "midnight", font: "serif", header: "centered", footer: "columns", featureLayout: "editorial" } },
  { id: "natural", label: "Natural", description: "An open split introduction and softly shaped content.",
    settings: { designStyle: "organic", heroLayout: "split", galleryLayout: "grid", contactLayout: "banner", palette: "forest", font: "system", header: "minimal", footer: "simple", featureLayout: "cards" } },
  { id: "clean", label: "Clean", description: "A focused centered introduction and organized highlights.",
    settings: { designStyle: "minimal", heroLayout: "centered", galleryLayout: "grid", contactLayout: "stacked", palette: "ocean", font: "system", header: "action", footer: "columns", featureLayout: "grid" } },
] as const satisfies readonly { id: string; label: string; description: string; settings: DesignSettings }[];

/** Explicit art direction, not an index/modulo reskin. Each signature differs. */
export const starterDesigns = {
  restaurant: { ...designPresets[0].settings, heroLayout: "split", featureLayout: "editorial", galleryLayout: "mosaic" },
  "salon-barbershop": { ...designPresets[2].settings, heroLayout: "split", galleryLayout: "strip", contactLayout: "banner" },
  "retail-shop": { ...designPresets[4].settings, heroLayout: "poster", featureLayout: "bento", palette: "sand" },
  "farm-agribusiness": { ...designPresets[3].settings, galleryLayout: "mosaic", featureLayout: "list" },
  "transport-logistics": { ...designPresets[1].settings, heroLayout: "text", palette: "ocean", featureLayout: "editorial" },
  "hotel-guesthouse": { ...designPresets[2].settings, heroLayout: "poster", galleryLayout: "strip", featureLayout: "cards" },
  "fashion-store": { ...designPresets[0].settings, heroLayout: "poster", galleryLayout: "strip", footer: "statement", palette: "plum" },
  "electronics-shop": { ...designPresets[4].settings, heroLayout: "split", featureLayout: "bento", galleryLayout: "strip" },
  "food-delivery": { ...designPresets[1].settings, heroLayout: "split", palette: "sand", galleryLayout: "grid" },
  "crafts-art-market": { ...designPresets[3].settings, heroLayout: "poster", galleryLayout: "mosaic", footer: "statement", featureLayout: "editorial" },
  photography: { ...designPresets[0].settings, heroLayout: "poster", galleryLayout: "mosaic", palette: "midnight", featureLayout: "list" },
  "design-studio": { ...designPresets[1].settings, galleryLayout: "mosaic", featureLayout: "bento", palette: "ocean" },
  "music-artist": { ...designPresets[2].settings, heroLayout: "poster", featureLayout: "editorial", contactLayout: "banner", palette: "plum" },
  "writer-blogger": { ...designPresets[0].settings, heroLayout: "text", font: "serif", galleryLayout: "strip", contactLayout: "stacked" },
  "ngo-charity": { ...designPresets[3].settings, heroLayout: "centered", featureLayout: "bento", contactLayout: "split" },
  "church-ministry": { ...designPresets[0].settings, heroLayout: "centered", palette: "forest", featureLayout: "list" },
  "school-academy": { ...designPresets[4].settings, heroLayout: "split", featureLayout: "editorial", contactLayout: "banner" },
  "sports-club": { ...designPresets[1].settings, heroLayout: "poster", palette: "forest", galleryLayout: "grid", contactLayout: "split" },
  wedding: { ...designPresets[2].settings, palette: "sand", galleryLayout: "mosaic", contactLayout: "stacked", featureLayout: "cards" },
  "conference-summit": { ...designPresets[4].settings, heroLayout: "text", featureLayout: "editorial", footer: "statement", galleryLayout: "strip" },
  "festival-concert": { ...designPresets[1].settings, palette: "midnight", heroLayout: "centered", galleryLayout: "strip", featureLayout: "grid" },
} as const satisfies Record<string, DesignSettings>;
