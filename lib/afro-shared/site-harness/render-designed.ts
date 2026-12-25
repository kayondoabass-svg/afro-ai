import { palettes, illustrationData, type SiteManifest, type SiteResources } from "./catalog";
import { locationHtml } from "./location";
import { designStyles } from "./designs";

const e = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const onColor = (hex: string) => {
  const rgb = [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .179 ? "#000000" : "#ffffff";
};
const sectionTitles = { features: "What we do", gallery: "In focus", blog: "Journal", contact: "Let's talk" } as const;

/** Bounded, token-driven renderer for manifests that opted into the design system. */
export function renderDesigned(m: SiteManifest, resources: SiteResources): string {
  const p = palettes[m.palette], accent = m.accent || p.accent, onAccent = onColor(accent);
  const styleId = m.designStyle || "minimal", st = designStyles[styleId];
  const hero = m.heroLayout || "text", gallery = m.galleryLayout || "grid", contact = m.contactLayout || "stacked";
  const dataImage = (s: string) => /^(?:data:image\/(?:webp|png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+|assets\/images\/[a-f0-9-]+\.webp)$/.test(s) ? s : "";
  const font = resources.fontDataUrl && /^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/.test(resources.fontDataUrl) ? resources.fontDataUrl : "";
  const form = resources.formAction && /^https:\/\/[a-z0-9.-]+(?::\d+)?\/api\/forms\/[1-9]\d*\/submit$/.test(resources.formAction) ? resources.formAction : "";
  const imgs = m.images.map(i => ({ src: dataImage(illustrationData(i.id) || resources.images?.[i.id] || ""), alt: i.alt })).filter(i => i.src);
  const fig = (i: { src: string; alt: string }, cls = "") => `<figure class="${cls}"><img src="${i.src}" alt="${e(i.alt)}" width="800" height="500" loading="lazy"/></figure>`;
  const hasContact = m.sections.includes("contact");
  const cta = hasContact ? '<a class="button" href="#contact">Get in touch</a>' : "";
  const secondary = m.sections.find(s => s !== "hero" && s !== "contact");
  const cta2 = secondary ? `<a class="link-arrow" href="#${secondary}">See ${sectionTitles[secondary as keyof typeof sectionTitles].toLowerCase()}</a>` : "";
  const lead = imgs[0];

  const heroHtml = {
    text: `<section data-hero-layout="${hero}" class="hero hero-text"><p class="eyebrow">${e(m.name)}</p><h1>${e(m.headline)}</h1><p class="intro">${e(m.subtitle)}</p><div class="actions">${cta}${cta2}</div></section>`,
    split: `<section data-hero-layout="${hero}" class="hero hero-split"><div class="hero-copy"><p class="eyebrow">${e(m.name)}</p><h1>${e(m.headline)}</h1><p class="intro">${e(m.subtitle)}</p><div class="actions">${cta}${cta2}</div></div><div class="hero-media">${lead ? fig(lead) : `<div class="monogram" aria-hidden="true">${e(m.name.trim().charAt(0).toUpperCase())}</div>`}<p class="hero-note">${e(m.features[0].title)}</p></div></section>`,
    centered: `<section data-hero-layout="${hero}" class="hero hero-centered"><p class="eyebrow">Welcome to ${e(m.name)}</p><h1>${e(m.headline)}</h1><p class="intro">${e(m.subtitle)}</p><div class="actions">${cta}${cta2}</div>${lead ? fig(lead, "hero-wide") : ""}</section>`,
    poster: `<section data-hero-layout="${hero}" class="hero hero-poster${lead ? " has-image" : ""}">${lead ? `<img class="poster-bg" src="${lead.src}" alt="" width="1200" height="750"/>` : ""}<div class="poster-copy"><p class="eyebrow">${e(m.name)}</p><h1>${e(m.headline)}</h1><p class="intro">${e(m.subtitle)}</p><div class="actions">${cta}</div></div></section>`,
  }[hero];

  const fl = m.featureLayout;
  const featureItems = m.features.map((f, i) => fl === "editorial"
    ? `<article class="row"><span class="num" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span><h3>${e(f.title)}</h3><p>${e(f.text)}</p></article>`
    : fl === "list"
      ? `<article class="item"><h3>${e(f.title)}</h3><p>${e(f.text)}</p></article>`
      : `<article class="card${fl === "bento" && i === 0 ? " lead" : ""}"><h3>${e(f.title)}</h3><p>${e(f.text)}</p></article>`).join("");

  const galleryInner = imgs.length ? imgs.map((i, n) => fig(i, gallery === "mosaic" && n === 0 ? "big" : "")).join("") : "<p>Add photos or illustrations to this gallery.</p>";
  const formHtml = form ? `<form action="${e(form)}" method="post"><label>Your name<input name="name" maxlength="120" required autocomplete="name"/></label><label>Your email<input name="email" type="email" maxlength="254" required autocomplete="email"/></label><label>Message<textarea name="message" maxlength="4000" required></textarea></label><button class="button" type="submit">Send message</button><p class="small">Your request is sent to this site's configured form. The next page shows its result; email delivery is not guaranteed.</p></form>` : "";
  const mail = m.contactEmail ? `<p class="mail"><a href="mailto:${e(m.contactEmail)}">${e(m.contactEmail)}</a></p>` : "";
  const place = locationHtml(m.plusCode);
  const setup = !form && !m.contactEmail ? '<p>Contact setup required. Add a contact address or connect an existing form.</p>' : "";

  const sections: Record<SiteManifest["sections"][number], string> = {
    hero: heroHtml,
    features: `<section id="features" class="features-sec fl-${fl}"><div class="sec-head"><p class="kicker">01 / Highlights</p><h2>What we do</h2></div><div class="features ${fl}">${featureItems}</div></section>`,
    gallery: `<section id="gallery" class="gallery-sec"><div class="sec-head"><p class="kicker">Gallery</p><h2>In focus</h2></div>${gallery === "strip" && imgs.length ? `<div data-gallery-layout="strip" class="gallery strip" role="region" aria-label="Gallery, scroll sideways" tabindex="0">${galleryInner}</div>` : `<div data-gallery-layout="${gallery}" class="gallery ${gallery}">${galleryInner}</div>`}</section>`,
    blog: `<section id="blog"><div class="sec-head"><p class="kicker">Writing</p><h2>Journal</h2></div><div class="posts">${m.posts.map(post => `<article class="card"><h3><a href="#article-${e(post.id)}">${e(post.title)}</a></h3><p>${e(post.summary)}</p><a class="link-arrow" href="#article-${e(post.id)}">Read article</a></article>`).join("") || "<p>Articles will appear here when added.</p>"}</div>${m.posts.map(post => `<article class="post" id="article-${e(post.id)}"><h2>${e(post.title)}</h2><p class="intro">${e(post.summary)}</p><div class="prose">${e(post.body)}</div><a href="#blog">Back to journal</a></article>`).join("")}</section>`,
    contact: contact === "banner"
      ? `<section id="contact" data-contact-layout="${contact}" class="contact contact-banner"><div class="band"><h2>Let's talk</h2><p>${e(m.subtitle)}</p>${mail}${place}${setup}</div>${formHtml ? `<div class="contact-form">${formHtml}</div>` : ""}</section>`
      : contact === "split"
        ? `<section id="contact" data-contact-layout="${contact}" class="contact contact-split"><div><p class="kicker">Contact</p><h2>Let's talk</h2><p class="intro">Use the details below to get in touch.</p>${mail}${place}${setup}</div>${formHtml ? `<div class="contact-form">${formHtml}</div>` : ""}</section>`
        : `<section id="contact" data-contact-layout="${contact}" class="contact contact-stacked"><h2>Let's talk</h2>${mail}${place}${setup}${formHtml}</section>`,
  };
  const nav = m.sections.filter(s => s !== "hero").map(s => `<a href="#${s}">${s[0].toUpperCase() + s.slice(1)}</a>`).join("");
  const bodyFont = m.font === "serif" ? "Georgia,serif" : m.font === "inter" && font ? "HarnessInter,system-ui,sans-serif" : "system-ui,-apple-system,sans-serif";
  const headFont = st.headingFont === "inherit" ? bodyFont : st.headingFont;
  const footerHtml = m.footer === "statement"
    ? `<footer class="statement"><p class="big-name">${e(m.name)}</p><div class="foot-row"><p>${e(m.footerText)}</p><nav aria-label="Footer navigation">${nav}</nav></div>`
    : m.footer === "columns" ? `<footer class="columns"><div><p class="brand">${e(m.name)}</p><p>${e(m.footerText)}</p></div><nav aria-label="Footer navigation">${nav}</nav>`
      : `<footer class="simple"><p>${e(m.footerText)}</p>`;

  const css = `${font && m.font === "inter" ? `@font-face{font-family:HarnessInter;src:url("${font}") format("woff2");font-style:normal;font-weight:100 900;font-display:swap}` : ""}
:root{--site-bg:${p.background};--site-surface:${p.surface};--site-text:${p.text};--site-muted:${p.muted};--site-accent:${accent};--site-on-accent:${onAccent};--r:${st.radius};--bw:${st.borderWidth};--sh:${st.shadow};--hf:${headFont};--line:${p.text}40;--soft:${p.text}29;--mline:${p.muted}4d;--hover:${p.surface}99}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:2rem}body{margin:0;background:var(--site-bg);color:var(--site-text);font-family:${bodyFont};line-height:1.65;overflow-wrap:anywhere}
a{color:inherit;text-underline-offset:.25em}a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible,[tabindex]:focus-visible{outline:3px solid var(--site-accent);outline-offset:4px}
header,main,footer{width:min(1160px,calc(100% - 40px));margin:auto}
header{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;padding:24px 0;border-bottom:var(--bw) solid var(--mline)}header.centered{flex-direction:column;text-align:center}
.brand{font-family:var(--hf);font-weight:750;text-decoration:none;font-size:1.25rem;margin:0}nav{display:flex;gap:20px;flex-wrap:wrap}nav a{text-decoration:none;font-weight:550}nav a:hover{text-decoration:underline}
h1,h2,h3{font-family:var(--hf);text-wrap:balance}h1{font-size:clamp(2.3rem,6.5vw,5.4rem);line-height:1.04;letter-spacing:-.04em;margin:18px 0 24px}h2{font-size:clamp(1.7rem,4vw,2.6rem);line-height:1.15;margin:0 0 8px}h3{font-size:1.2rem;line-height:1.3;margin:0 0 8px}
section{padding:72px 0}.sec-head{margin-bottom:32px}.kicker,.eyebrow{text-transform:uppercase;letter-spacing:.16em;font-size:.76rem;font-weight:700;color:var(--site-muted);margin:0}
.intro{font-size:1.18rem;max-width:62ch;color:var(--site-muted)}.small{font-size:.85rem;color:var(--site-muted)}
.actions{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:center;margin-top:8px}
.button{display:inline-flex;align-items:center;justify-content:center;background:var(--site-accent);color:var(--site-on-accent);border:var(--bw) solid var(--site-accent);border-radius:var(--r);padding:14px 24px;min-height:44px;font:inherit;font-weight:650;text-decoration:none;cursor:pointer;box-shadow:var(--sh);transition:transform .18s ease,box-shadow .18s ease}
.button:hover{transform:translateY(-2px)}.link-arrow{font-weight:650;text-decoration:none;border-bottom:2px solid var(--site-accent);padding-bottom:2px}.link-arrow::after{content:" \\2192"}
figure{margin:0}img{width:100%;height:auto;display:block;border-radius:var(--r);object-fit:cover}
.card{padding:28px;background:var(--site-surface);border-radius:var(--r);border:var(--bw) solid var(--soft);box-shadow:var(--sh);min-width:0;transition:transform .2s ease}.card:hover{transform:translateY(-3px)}.card p,.item p,.row p{color:var(--site-muted);margin:0}
/* Hero compositions */
.hero{padding:clamp(56px,10vw,128px) 0}.hero-text{max-width:920px}
.hero-split{display:grid;grid-template-columns:1.1fr .9fr;gap:clamp(28px,5vw,72px);align-items:center}.hero-media{position:relative}.hero-media img{aspect-ratio:4/5;box-shadow:var(--sh)}
.monogram{aspect-ratio:4/5;display:grid;place-items:center;background:var(--site-surface);border-radius:var(--r);border:var(--bw) solid var(--site-text);font-family:var(--hf);font-size:clamp(6rem,18vw,14rem);color:var(--site-accent)}
.hero-note{position:absolute;left:-18px;bottom:24px;margin:0;background:var(--site-bg);border:var(--bw) solid var(--site-text);border-radius:var(--r);padding:10px 16px;font-weight:650;box-shadow:var(--sh);max-width:80%}
.hero-centered{text-align:center;display:flex;flex-direction:column;align-items:center}.hero-centered .intro{margin-inline:auto}.hero-centered .actions{justify-content:center}.hero-centered h1{max-width:16ch}.hero-wide{width:100%;margin-top:56px}.hero-wide img{aspect-ratio:21/9}
.hero-poster{position:relative;margin-top:24px;min-height:min(78vh,720px);display:flex;align-items:flex-end;padding:clamp(28px,6vw,72px);border-radius:var(--r);overflow:hidden;background:var(--site-accent);color:var(--site-on-accent)}
.hero-poster .poster-bg{position:absolute;inset:0;width:100%;height:100%;border-radius:0}.hero-poster.has-image{color:#ffffff}.hero-poster.has-image::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.62) 0%,rgba(0,0,0,.84) 100%);z-index:1}
.poster-copy{position:relative;z-index:2;max-width:880px}.hero-poster h1{font-size:clamp(2.6rem,8.5vw,7rem);text-transform:${styleId === "bold" ? "uppercase" : "none"}}.hero-poster .intro,.hero-poster .eyebrow{color:inherit;opacity:.9}.hero-poster.has-image .button{background:#ffffff;color:#000000;border-color:#ffffff}.hero-poster:not(.has-image) .button{background:var(--site-on-accent);color:var(--site-accent);border-color:var(--site-on-accent)}
/* Feature compositions */
.features{display:grid;gap:20px}.features.cards{grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}.features.grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr))}.features.grid .card{padding:22px}
.features.list{grid-template-columns:repeat(2,minmax(0,1fr));gap:0 48px}.item{padding:22px 0;border-top:var(--bw) solid var(--line);border-top-width:max(var(--bw),1px)}
.features.bento{grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:minmax(150px,auto)}.features.bento .card{grid-column:span 2}.features.bento .card.lead{grid-row:span 2;background:var(--site-accent);color:var(--site-on-accent);display:flex;flex-direction:column;justify-content:flex-end}.features.bento .card.lead h3{font-size:clamp(1.6rem,3vw,2.3rem)}.features.bento .card.lead p{color:inherit;opacity:.88}.features.bento .card:nth-child(n+4){grid-column:span 1}
.features.editorial{display:block;border-bottom:1px solid var(--line)}.row{display:grid;grid-template-columns:90px minmax(0,1fr) minmax(0,1.4fr);gap:24px;padding:30px 0;border-top:1px solid var(--line);align-items:baseline;transition:background-color .2s ease}.row:hover{background:var(--hover)}.num{font-family:var(--hf);font-size:2rem;color:var(--site-accent);font-weight:700}.row h3{font-size:1.5rem}
/* Gallery compositions */
.gallery.grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}
.gallery.mosaic{display:grid;gap:14px;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:200px}.gallery.mosaic figure,.gallery.mosaic img{height:100%}.gallery.mosaic .big{grid-column:span 2;grid-row:span 2}
.gallery.strip{display:flex;gap:18px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:14px;overscroll-behavior-x:contain}.gallery.strip figure{flex:0 0 min(78%,440px);scroll-snap-align:start}.gallery.strip img{aspect-ratio:3/4}
/* Blog */.posts{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}.post{padding:40px 0;border-top:1px solid var(--line);max-width:72ch}.prose{white-space:pre-wrap}
/* Contact compositions */
form{max-width:600px}label{display:block;margin:16px 0;font-weight:550}input,textarea{display:block;width:100%;margin-top:6px;background:var(--site-bg);color:var(--site-text);border:1px solid var(--site-muted);padding:12px;border-radius:min(var(--r),10px);font:inherit;min-height:44px}textarea{min-height:120px}
.mail{font-family:var(--hf);font-size:clamp(1.2rem,3vw,1.8rem);font-weight:650}
.contact-split{display:grid;grid-template-columns:.9fr 1.1fr;gap:clamp(28px,5vw,72px);align-items:start}.contact-form{background:var(--site-surface);padding:clamp(20px,4vw,36px);border-radius:var(--r);border:var(--bw) solid var(--soft);box-shadow:var(--sh)}
.contact-banner .band{background:var(--site-accent);color:var(--site-on-accent);padding:clamp(32px,7vw,80px);border-radius:var(--r);text-align:center}.contact-banner .band h2{font-size:clamp(2.2rem,6vw,4rem)}.contact-banner .band p{max-width:56ch;margin-inline:auto}.contact-banner .contact-form{max-width:680px;margin:-28px auto 0;position:relative}
/* Footer */footer{padding:40px 0;border-top:var(--bw) solid var(--mline);border-top-width:max(var(--bw),1px)}footer.columns{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap}
footer.statement .big-name{font-family:var(--hf);font-size:clamp(2.6rem,11vw,8rem);line-height:.95;letter-spacing:-.05em;font-weight:800;margin:0 0 24px}.foot-row{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;color:var(--site-muted)}
.hero-poster :focus-visible,.band :focus-visible,.card.lead :focus-visible{outline-color:currentColor}.skip{position:absolute;top:-100px;left:20px;padding:10px;background:var(--site-bg)}.skip:focus{top:0}
/* Style signatures */
.s-classic h2{border-bottom:1px solid var(--site-text);padding-bottom:12px}.s-classic .eyebrow,.s-classic .kicker{font-family:Georgia,serif;font-style:italic;text-transform:none;letter-spacing:0;font-size:1rem}
.s-bold h1,.s-bold h2{font-weight:850;letter-spacing:-.05em}.s-bold .kicker{color:var(--site-accent)}.s-bold .card:hover{transform:translate(-2px,-2px)}
.s-luxury h1,.s-luxury h2{font-weight:400;letter-spacing:-.02em}.s-luxury .eyebrow,.s-luxury .kicker{letter-spacing:.32em}.s-luxury section{padding:96px 0}
.s-organic .hero-media img,.s-organic .monogram{border-radius:200px 200px var(--r) var(--r)}.s-organic .hero-note{border-width:0}.s-organic .item{border-top-style:dashed}
.s-minimal h1{font-weight:650;letter-spacing:-.05em}.s-minimal .kicker{color:var(--site-accent)}
@media(max-width:760px){.hero-split,.contact-split{grid-template-columns:1fr}.hero-media img,.monogram{aspect-ratio:4/3}.hero-note{left:12px}.features.list{grid-template-columns:1fr}.features.bento{grid-template-columns:1fr 1fr}.features.bento .card,.features.bento .card:nth-child(n+4){grid-column:span 2}.features.bento .card.lead{grid-row:auto;min-height:220px}.row{grid-template-columns:1fr;gap:6px}.gallery.mosaic{grid-template-columns:1fr 1fr;grid-auto-rows:150px}section,.s-luxury section{padding:44px 0}nav{gap:14px}header{padding:18px 0}.hero-poster{min-height:520px;padding:24px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}`;

  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="description" content="${e(m.subtitle)}"/><title>${e(m.name)}</title><style>
${css}
</style></head><body data-design-style="${styleId}" class="s-${styleId}"><a class="skip" href="#main">Skip to content</a><header class="${m.header}"><a class="brand" href="#main">${e(m.name)}</a><nav aria-label="Main navigation">${nav}</nav>${m.header === "action" && hasContact ? '<a class="button" href="#contact">Contact</a>' : ""}</header><main id="main">${m.sections.map(s => sections[s]).join("")}</main>${footerHtml}${resources.imageCredits?.length ? `<details><summary>Image credits</summary><ul>${resources.imageCredits.map(c => `<li>${e(c)}</li>`).join("")}</ul></details>` : ""}</footer></body></html>`;
}
