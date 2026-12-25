import { renderDesigned } from "./render-designed";
import { locationHtml } from "./location";
import { palettes, siteManifestSchema, illustrationData, type SiteManifest, type SiteResources } from "./catalog";

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const contrast = (hex: string) => {
  const rgb = [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .179 ? "#000000" : "#ffffff";
};
export function checkSite(input: unknown, resources: SiteResources = {}) {
  const m = siteManifestSchema.parse(input);
  const warnings: string[] = [];
  if (!m.contactEmail && !m.formId) warnings.push("Contact has no address or connected form. Setup is required.");
  if (m.formId && !resources.formAction) warnings.push("The selected form is not connected.");
  if (m.font === "inter" && !resources.fontDataUrl) warnings.push("Inter is unavailable. System fonts will be used.");
  for (const image of m.images) if (!illustrationData(image.id) && !resources.images?.[image.id]) warnings.push(`Image unavailable: ${image.alt}`);
  if (m.sections.includes("blog") && !m.posts.length) warnings.push("Add an article to populate the blog.");
  return { warnings, aiRequests: 0 as const, scope: "Local checks only; not a complete security audit." };
}
export function renderSite(input: unknown, resources: SiteResources = {}): string {
  const m = siteManifestSchema.parse(input);
  // Saved manifests without any design field keep the exact original output.
  if (m.designStyle || m.heroLayout || m.galleryLayout || m.contactLayout || m.featureLayout === "bento" || m.featureLayout === "editorial" || m.footer === "statement") return renderDesigned(m, resources);
  return renderLegacy(m, resources);
}
function renderLegacy(m: SiteManifest, resources: SiteResources): string {
  const e = escapeHtml;
  const p = palettes[m.palette], accent = m.accent || p.accent;
  // Only internally resolved resources reach HTML. Reject active URLs even in preview.
  const dataImage = (s: string) => /^(?:data:image\/(?:webp|png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+|assets\/images\/[a-f0-9-]+\.webp)$/.test(s) ? s : "";
  const font = resources.fontDataUrl && /^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/.test(resources.fontDataUrl) ? resources.fontDataUrl : "";
  const form = resources.formAction && /^https:\/\/[a-z0-9.-]+(?::\d+)?\/api\/forms\/[1-9]\d*\/submit$/.test(resources.formAction) ? resources.formAction : "";
  const images = m.images.map(image => {
    const src = dataImage(illustrationData(image.id) || resources.images?.[image.id] || "");
    return src ? `<figure><img src="${src}" alt="${e(image.alt)}" width="800" height="500" loading="lazy"/></figure>` : "";
  }).join("");
  const sections: Record<SiteManifest["sections"][number], string> = {
    hero: `<section class="hero"><p class="eyebrow">${e(m.name)}</p><h1>${e(m.headline)}</h1><p class="intro">${e(m.subtitle)}</p>${m.sections.includes("contact") ? '<a class="button" href="#contact">Get in touch</a>' : ""}</section>`,
    features: `<section id="features"><h2>What we do</h2><div class="features ${m.featureLayout}">${m.features.map(f => `<article class="card"><h3>${e(f.title)}</h3><p>${e(f.text)}</p></article>`).join("")}</div></section>`,
    gallery: `<section id="gallery"><h2>In focus</h2><div class="gallery">${images || "<p>Add photos or illustrations to this gallery.</p>"}</div></section>`,
    blog: `<section id="blog"><h2>Journal</h2><div class="features grid">${m.posts.map(post => `<article class="card"><h3><a href="#article-${e(post.id)}">${e(post.title)}</a></h3><p>${e(post.summary)}</p><a href="#article-${e(post.id)}">Read article</a></article>`).join("") || "<p>Articles will appear here when added.</p>"}</div>${m.posts.map(post => `<article class="post" id="article-${e(post.id)}"><h2>${e(post.title)}</h2><p class="intro">${e(post.summary)}</p><div class="prose">${e(post.body)}</div><a href="#blog">Back to journal</a></article>`).join("")}</section>`,
    contact: `<section id="contact"><h2>Let's talk</h2>${m.contactEmail ? `<p><a href="mailto:${e(m.contactEmail)}">${e(m.contactEmail)}</a></p>` : ""}${locationHtml(m.plusCode)}${form ? `<form action="${e(form)}" method="post"><label>Your name<input name="name" maxlength="120" required autocomplete="name"/></label><label>Your email<input name="email" type="email" maxlength="254" required autocomplete="email"/></label><label>Message<textarea name="message" maxlength="4000" required></textarea></label><button class="button" type="submit">Send message</button><p>Your request is sent to this site's configured form. The next page shows its result; email delivery is not guaranteed.</p></form>` : !m.contactEmail ? '<p>Contact setup required. Add a contact address or connect an existing form.</p>' : ""}</section>`,
  };
  const nav = m.sections.filter(s => s !== "hero").map(s => `<a href="#${s}">${s[0].toUpperCase() + s.slice(1)}</a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="description" content="${e(m.subtitle)}"/><title>${e(m.name)}</title><style>
${font && m.font === "inter" ? `@font-face{font-family:HarnessInter;src:url("${font}") format("woff2");font-style:normal;font-weight:100 900;font-display:swap}` : ""}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:2rem}body{margin:0;background:${p.background};color:${p.text};font-family:${m.font === "serif" ? "Georgia,serif" : m.font === "inter" && font ? "HarnessInter,system-ui,sans-serif" : "system-ui,-apple-system,sans-serif"};line-height:1.65;overflow-wrap:anywhere}a{color:inherit;text-underline-offset:.25em}a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid ${accent};outline-offset:4px}header,main,footer{width:min(1120px,calc(100% - 40px));margin:auto}header{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;padding:28px 0;border-bottom:1px solid ${p.muted}44}header.centered{flex-direction:column;text-align:center}.brand{font-weight:750;text-decoration:none;font-size:1.25rem}nav{display:flex;gap:20px;flex-wrap:wrap}section{padding:60px 0}.hero{max-width:920px;padding:clamp(60px,12vw,150px) 0}.eyebrow{text-transform:uppercase;letter-spacing:.16em;font-size:.8rem;font-weight:700;color:${p.muted}}h1{font-size:clamp(2.4rem,7vw,5.7rem);line-height:1.06;letter-spacing:-.045em;margin:20px 0 28px}h2{font-size:clamp(1.7rem,4vw,2.5rem);line-height:1.2}h3{font-size:1.25rem;line-height:1.3}.intro{font-size:1.2rem;max-width:65ch;color:${p.muted}}.button{display:inline-flex;align-items:center;justify-content:center;background:${accent};color:${contrast(accent)};border:0;border-radius:8px;padding:14px 22px;min-height:44px;font:inherit;font-weight:650;text-decoration:none;cursor:pointer;margin-top:16px}.features,.gallery{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}.features.list{grid-template-columns:repeat(2,minmax(0,1fr))}.features.grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))}.card{padding:28px;background:${p.surface};border-radius:12px;min-width:0}.card p{color:${p.muted}}figure{margin:0}img{width:100%;height:auto;display:block;border-radius:12px}.post{padding:40px 0;border-top:1px solid ${p.muted}44;max-width:72ch}.prose{white-space:pre-wrap}form{max-width:600px}label{display:block;margin:16px 0}input,textarea{display:block;width:100%;background:${p.surface};color:${p.text};border:1px solid ${p.muted};padding:12px;border-radius:6px;font:inherit;min-height:44px}textarea{min-height:120px}footer{padding:36px 0;border-top:1px solid ${p.muted}44}footer.columns{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap}.skip{position:absolute;top:-100px;left:20px;padding:10px;background:${p.background}}.skip:focus{top:0}@media(max-width:640px){.features.list{grid-template-columns:1fr}section{padding:35px 0}nav{gap:14px}header{padding:20px 0}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
</style></head><body><a class="skip" href="#main">Skip to content</a><header class="${m.header}"><a class="brand" href="#main">${e(m.name)}</a><nav aria-label="Main navigation">${nav}</nav>${m.header === "action" && m.sections.includes("contact") ? '<a class="button" href="#contact">Contact</a>' : ""}</header><main id="main">${m.sections.map(s => sections[s]).join("")}</main><footer class="${m.footer}"><p>${e(m.footerText)}</p>${m.footer === "columns" ? `<nav aria-label="Footer navigation">${nav}</nav>` : ""}${resources.imageCredits?.length ? `<details><summary>Image credits</summary><ul>${resources.imageCredits.map(c => `<li>${e(c)}</li>`).join("")}</ul></details>` : ""}</footer></body></html>`;
}
