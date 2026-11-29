import { z } from "zod";

export const palettes = {
  forest: { background: "#f3f5ee", surface: "#e5ebdd", text: "#172d25", muted: "#435b4c", accent: "#205642", onAccent: "#ffffff" },
  ocean: { background: "#f1f8fa", surface: "#dfedf2", text: "#102e42", muted: "#405a6d", accent: "#115b78", onAccent: "#ffffff" },
  plum: { background: "#faf3f8", surface: "#f0e2ed", text: "#38213d", muted: "#684e69", accent: "#743460", onAccent: "#ffffff" },
  sand: { background: "#faf6ef", surface: "#eee6d7", text: "#342719", muted: "#685644", accent: "#845026", onAccent: "#ffffff" },
  midnight: { background: "#111c26", surface: "#20313e", text: "#f5f3ed", muted: "#bbced9", accent: "#d6e9b3", onAccent: "#17251d" },
} as const;
export const templates = [
  { id: "business", label: "Business", headline: "Make your next step a confident one.", subtitle: "Introduce your business and explain how you help your customers." },
  { id: "portfolio", label: "Portfolio", headline: "Good work, thoughtfully made.", subtitle: "Share your selected projects, your process and what matters to you." },
  { id: "restaurant", label: "Restaurant", headline: "A good place to come together.", subtitle: "Tell your story, share your menu and help guests find you." },
  { id: "services", label: "Services", headline: "Practical help. Personal attention.", subtitle: "Describe your services and how customers can get in touch." },
  { id: "community", label: "Community", headline: "Something better, built together.", subtitle: "Introduce your community, share your mission and welcome new members." },
] as const;
export const sectionTypes = ["hero", "features", "gallery", "blog", "contact"] as const;
const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const siteManifestSchema = z.object({
  version: z.literal(1),
  template: z.enum(["business", "portfolio", "restaurant", "services", "community"]),
  name: text(80),
  palette: z.enum(["forest", "ocean", "plum", "sand", "midnight"]),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  font: z.enum(["system", "serif", "inter"]),
  header: z.enum(["minimal", "centered", "action"]),
  footer: z.enum(["simple", "columns"]),
  featureLayout: z.enum(["cards", "list", "grid"]),
  headline: text(120),
  subtitle: text(400),
  footerText: text(300),
  contactEmail: z.union([z.literal(""), z.string().email().max(254)]),
  formId: z.number().int().positive().optional(),
  sections: z.array(z.enum(sectionTypes)).min(1).max(5).refine(s => new Set(s).size === s.length, "Sections cannot repeat."),
  features: z.array(z.object({ title: text(80), text: text(500) }).strict()).min(1).max(8),
  images: z.array(z.object({ id, alt: text(300) }).strict()).max(8),
  posts: z.array(z.object({ id, title: text(120), summary: text(300), body: text(12000) }).strict()).max(8)
    .refine(posts => new Set(posts.map(p => p.id)).size === posts.length, "Article identifiers cannot repeat."),
}).strict().superRefine((manifest, ctx) => {
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bAKIA[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}/.test(JSON.stringify(manifest))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Possible private credentials detected. Remove them before previewing or saving." });
  }
});
export type SiteManifest = z.infer<typeof siteManifestSchema>;
export type SiteResources = {
  fontDataUrl?: string;
  images?: Record<string, string>;
  imageCredits?: string[];
  formAction?: string;
};
export function createSite(template: SiteManifest["template"], name: string): SiteManifest {
  const preset = templates.find(t => t.id === template)!;
  return siteManifestSchema.parse({
    version: 1, template, name, palette: "forest", font: "system", header: "minimal",
    footer: "simple", featureLayout: "cards", headline: preset.headline, subtitle: preset.subtitle,
    footerText: `© ${new Date().getFullYear()} ${name}`, contactEmail: "",
    sections: ["hero", "features", "contact"],
    features: [{ title: "What we offer", text: "Add your first service or highlight." }, { title: "How we work", text: "Explain what customers can expect." }, { title: "Why it matters", text: "Tell your visitors what makes your work different." }],
    images: [], posts: [],
  });
}
export const stockIllustrations = [
  { id: "landscape", label: "Hills", tags: ["nature", "calm", "community"], color: "#587b58" },
  { id: "architecture", label: "Architecture", tags: ["business", "structure", "city"], color: "#bb815b" },
  { id: "orbit", label: "Orbit", tags: ["technology", "creative", "portfolio"], color: "#806493" },
] as const;
export function illustrationData(id: string): string | undefined {
  const item = stockIllustrations.find(i => i.id === id);
  if (!item) return undefined;
  const shapes = id === "landscape"
    ? '<circle cx="610" cy="110" r="54" fill="#edcf8a"/><path d="M0 380 210 170 420 380 650 200 800 360V500H0Z" fill="#fff" opacity=".5"/><path d="M0 460 300 230 610 500H0Z" fill="#fff" opacity=".25"/>'
    : id === "architecture"
      ? '<path d="M100 430V210L250 100V430M310 430V60H470V430M530 430V190H700V430" fill="none" stroke="#fff" stroke-width="20"/><path d="M70 450H730" stroke="#fff" stroke-width="8"/>'
      : '<circle cx="400" cy="250" r="105" fill="#fff" opacity=".3"/><ellipse cx="400" cy="250" rx="300" ry="100" transform="rotate(-25 400 250)" fill="none" stroke="#fff" stroke-width="14"/><circle cx="650" cy="110" r="30" fill="#edcf8a"/>';
  return `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><rect width="800" height="500" fill="${item.color}"/>${shapes}</svg>`)}`;
}
