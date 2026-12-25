import { z } from "zod";
import { isFullPlusCode } from "../plus-code";
import { designStyleIds, heroLayoutIds, galleryLayoutIds, contactLayoutIds, starterDesigns } from "./designs";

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
  starterId: z.string().regex(/^[a-z][a-z0-9-]{0,60}$/).optional(),
  name: text(80),
  palette: z.enum(["forest", "ocean", "plum", "sand", "midnight"]),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  font: z.enum(["system", "serif", "inter"]),
  header: z.enum(["minimal", "centered", "action"]),
  footer: z.enum(["simple", "columns", "statement"]),
  featureLayout: z.enum(["cards", "list", "grid", "bento", "editorial"]),
  // No defaults: old saved manifests must retain their existing layout.
  designStyle: z.enum(designStyleIds).optional(),
  heroLayout: z.enum(heroLayoutIds).optional(),
  galleryLayout: z.enum(galleryLayoutIds).optional(),
  contactLayout: z.enum(contactLayoutIds).optional(),
  headline: text(120),
  subtitle: text(400),
  footerText: text(300),
  contactEmail: z.union([z.literal(""), z.string().email().max(254)]),
  formId: z.number().int().positive().optional(),
  // Optional so existing saved sites stay valid.
  plusCode: z.string().trim().toUpperCase().max(20)
    .refine(code => code === "" || isFullPlusCode(code), "Enter a full Plus Code, such as 8FVC9G8F+6X. Short codes need a reference location.")
    .optional(),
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
// The existing 21-template library uses the same bounded renderer, not another
// document format. Integrations are disclosed rather than simulated in HTML.
export const starters = [
  { id: "restaurant", category: "Business", title: "Restaurant", template: "restaurant", summary: "Menu, opening hours and directions.", integration: "Ordering, reservations and payments need connected services." },
  { id: "salon-barbershop", category: "Business", title: "Salon & Barbershop", template: "services", summary: "Services, prices and a style gallery.", integration: "Appointment scheduling needs a connected booking service." },
  { id: "retail-shop", category: "Business", title: "Retail Shop", template: "business", summary: "Product highlights and shop information.", integration: "Live inventory and checkout need connected services." },
  { id: "farm-agribusiness", category: "Business", title: "Farm & Agribusiness", template: "business", summary: "Produce, seasonal information and buyer enquiries.", integration: "Enquiry collection needs an active form." },
  { id: "transport-logistics", category: "Business", title: "Transport & Logistics", template: "services", summary: "Routes, fleet and service information.", integration: "Fare calculations and bookings need connected services." },
  { id: "hotel-guesthouse", category: "Business", title: "Hotel & Guesthouse", template: "services", summary: "Rooms, rates and visitor information.", integration: "Availability, booking and payments need connected services." },
  { id: "fashion-store", category: "E-Commerce", title: "Fashion Store", template: "business", summary: "Collection highlights and a lookbook.", integration: "Cart, checkout and stock need connected commerce services." },
  { id: "electronics-shop", category: "E-Commerce", title: "Electronics Shop", template: "business", summary: "Product specifications and service highlights.", integration: "Comparison tools, credit and payments need connected services." },
  { id: "food-delivery", category: "E-Commerce", title: "Food Delivery", template: "restaurant", summary: "Menu highlights and delivery area information.", integration: "Orders, tracking and payments need connected services." },
  { id: "crafts-art-market", category: "E-Commerce", title: "Crafts & Art Market", template: "portfolio", summary: "Craft collections and the makers' stories.", integration: "Custom orders, shipping and checkout need connected services." },
  { id: "photography", category: "Portfolio", title: "Photography", template: "portfolio", summary: "A selected-work gallery and package information.", integration: "Client booking needs a connected service." },
  { id: "design-studio", category: "Portfolio", title: "Design Studio", template: "portfolio", summary: "Selected projects, process and studio information.", integration: "Enquiry collection needs an active form." },
  { id: "music-artist", category: "Portfolio", title: "Music Artist", template: "portfolio", summary: "Releases, artist information and event highlights.", integration: "Streaming players and bookings need connected services." },
  { id: "writer-blogger", category: "Portfolio", title: "Writer & Blogger", template: "portfolio", summary: "Author information and editable static articles.", integration: "Newsletter subscriptions and a live CMS need connected services." },
  { id: "church-ministry", category: "Community", title: "Church & Ministry", template: "community", summary: "Service information, mission and announcements.", integration: "Donations and sermon streaming need connected services." },
  { id: "school-academy", category: "Community", title: "School & Academy", template: "community", summary: "Courses, admissions information and school news.", integration: "Parent portals and fee payments need connected services." },
  { id: "ngo-charity", category: "Community", title: "NGO & Charity", template: "community", summary: "Mission, impact stories and volunteering information.", integration: "Volunteer registration and donations need connected services." },
  { id: "sports-club", category: "Community", title: "Sports Club", template: "community", summary: "Team information, event highlights and a gallery.", integration: "Live results and membership registration need connected services." },
  { id: "wedding", category: "Events", title: "Wedding", template: "community", summary: "Celebration details, venue information and photos.", integration: "RSVP collection and gift registries need connected services." },
  { id: "conference-summit", category: "Events", title: "Conference & Summit", template: "business", summary: "Agenda, speaker highlights and venue information.", integration: "Ticket sales and registration need connected services." },
  { id: "festival-concert", category: "Events", title: "Festival & Concert", template: "portfolio", summary: "Lineup highlights, venue details and event information.", integration: "Ticket sales and live schedules need connected services." },
] as const;
export function createStarter(starterId: string, name: string): SiteManifest {
  const starter = starters.find(s => s.id === starterId);
  if (!starter) throw new Error("Choose a template from the existing library.");
  const m = createSite(starter.template, name);
  const design = starterDesigns[starter.id];
  return siteManifestSchema.parse({
    ...m, starterId, headline: name, subtitle: starter.summary,
    ...design,
    sections: starter.category === "Portfolio" ? ["hero", "gallery", "features", "blog", "contact"] : ["hero", "features", "gallery", "contact"],
    features: [{ title: "Discover", text: starter.summary }, { title: "Our story", text: `Tell visitors about ${name}.` }, { title: "Get in touch", text: "Add your contact details and next steps." }],
    images: [{ id: starter.category === "Portfolio" ? "orbit" : starter.category === "Community" ? "landscape" : "architecture", alt: `${starter.title} illustration` }],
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
