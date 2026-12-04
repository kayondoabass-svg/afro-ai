// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createSite, createStarter, siteManifestSchema, starters, type SiteManifest } from "@shared/site-harness/catalog";
import { designPresets, starterDesigns, heroLayoutIds, galleryLayoutIds, contactLayoutIds } from "@shared/site-harness/designs";
import { checkSite, renderSite } from "@shared/site-harness/render";

const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
const legacy: SiteManifest = {
  version: 1, template: "restaurant", starterId: "restaurant", name: "Harbor Kitchen",
  palette: "forest", font: "system", header: "action", footer: "simple", featureLayout: "cards",
  headline: "Harbor Kitchen", subtitle: "Menu, opening hours and directions.",
  footerText: "© 2026 Harbor Kitchen", contactEmail: "",
  sections: ["hero", "features", "gallery", "contact"],
  features: [
    { title: "Discover", text: "Menu, opening hours and directions." },
    { title: "Our story", text: "Tell visitors about Harbor Kitchen." },
    { title: "Get in touch", text: "Add your contact details and next steps." },
  ], images: [{ id: "architecture", alt: "Restaurant illustration" }], posts: [],
};

describe("Distinct template designs without provider dependencies", () => {
  it("explicitly directs all 21 starters, with no missing or extra IDs", () => {
    expect(starters).toHaveLength(21);
    expect(Object.keys(starterDesigns).sort()).toEqual(starters.map(s => s.id).sort());
    const structures = starters.map(s => {
      const m = createStarter(s.id, "Customer");
      return [m.heroLayout, m.featureLayout, m.galleryLayout, m.contactLayout, m.header, m.footer].join("/");
    });
    expect(new Set(structures).size).toBe(21);
  });

  it.each(starters)("renders $id from the same validated document, without network requests", starter => {
    const network = vi.spyOn(globalThis, "fetch");
    try {
      const m = createStarter(starter.id, "Customer Studio");
      expect(siteManifestSchema.parse(JSON.parse(JSON.stringify(m)))).toEqual(m);
      const html = renderSite(m);
      const doc = parse(html);
      expect(doc.body.dataset.designStyle).toBe(m.designStyle);
      expect(doc.querySelector(".hero")?.getAttribute("data-hero-layout")).toBe(m.heroLayout);
      expect(doc.querySelector(".gallery")?.getAttribute("data-gallery-layout")).toBe(m.galleryLayout);
      expect(doc.querySelector("#contact")?.getAttribute("data-contact-layout")).toBe(m.contactLayout);
      expect(doc.querySelector("h1")?.textContent).toBe(m.headline);
      expect(doc.querySelectorAll("main > section")).toHaveLength(m.sections.length);
      expect(doc.querySelector("script, link, iframe")).toBeNull();
      expect(html).not.toMatch(/https?:\/\/|fonts\.google/);
      expect(network).not.toHaveBeenCalled();
      expect(checkSite(m).aiRequests).toBe(0);
    } finally { network.mockRestore(); }
  });

  it("keeps the exact legacy HTML, not an interpretation of the new starter", () => {
    expect(siteManifestSchema.parse(legacy)).toEqual(legacy);
    const before = readFileSync("artifacts/mockup-sandbox/src/components/mockups/template-versions/_fixtures/current.html", "utf8");
    expect(renderSite(legacy)).toBe(before);
    expect(parse(renderSite(legacy)).body.hasAttribute("data-design-style")).toBe(false);
  });

  it.each(heroLayoutIds)("supports the %s introduction on an old site by itself", heroLayout => {
    const doc = parse(renderSite({ ...legacy, heroLayout }));
    expect(doc.querySelector(".hero")?.getAttribute("data-hero-layout")).toBe(heroLayout);
    if (heroLayout === "split") expect(doc.querySelector(".hero-copy + .hero-media")).not.toBeNull();
    if (heroLayout === "poster") expect(doc.querySelector(".poster-bg + .poster-copy")).not.toBeNull();
    if (heroLayout === "centered") expect(doc.querySelector(".hero-wide")).not.toBeNull();
  });
  it.each(galleryLayoutIds)("supports the %s gallery by itself", galleryLayout => {
    expect(parse(renderSite({ ...legacy, galleryLayout })).querySelector(".gallery")?.getAttribute("data-gallery-layout")).toBe(galleryLayout);
  });
  it.each(contactLayoutIds)("supports the %s contact layout by itself", contactLayout => {
    const doc = parse(renderSite({ ...legacy, contactLayout }, { formAction: "https://example.com/api/forms/1/submit" }));
    expect(doc.querySelector("#contact")?.getAttribute("data-contact-layout")).toBe(contactLayout);
    expect(doc.querySelector("form")?.getAttribute("action")).toBe("https://example.com/api/forms/1/submit");
  });
  it.each(["bento", "editorial"] as const)("does not silently ignore %s selected on an old site", featureLayout => {
    expect(parse(renderSite({ ...legacy, featureLayout })).querySelector(`.features.${featureLayout}`)).not.toBeNull();
  });
  it("does not silently ignore the statement footer selected on an old site", () => {
    expect(parse(renderSite({ ...legacy, footer: "statement" })).querySelector("footer.statement")).not.toBeNull();
  });

  it.each(designPresets)("preserves content and service selection while switching to $label", preset => {
    const original = { ...legacy, formId: 17, contactEmail: "hello@example.test" };
    const styled = siteManifestSchema.parse({ ...original, ...preset.settings, accent: undefined });
    for (const key of ["name", "headline", "subtitle", "footerText", "features", "images", "posts", "sections", "formId", "contactEmail"] as const) {
      expect(styled[key]).toEqual(original[key]);
    }
    const html = renderSite(styled);
    expect(parse(html).body.dataset.designStyle).toBe(preset.settings.designStyle);
    expect(html).not.toContain("<script");
  });

  it("rejects arbitrary styling/URLs and escapes user content on the new rendering path", () => {
    for (const field of ["designStyle", "heroLayout", "galleryLayout", "contactLayout"]) {
      expect(siteManifestSchema.safeParse({ ...legacy, [field]: '";background:url(https://attacker.test)' }).success).toBe(false);
    }
    expect(siteManifestSchema.safeParse({ ...legacy, customCss: "body{display:none}" }).success).toBe(false);
    const m = {
      ...createStarter("photography", 'Studio <script>alert("x")</script>'),
      headline: '<img src=x onerror="alert(1)">',
      features: [{ title: "<svg onload=alert(1)>", text: "</style><script>evil</script>" }],
      images: [{ id: "untrusted", alt: '" onerror="evil' }],
    };
    const doc = parse(renderSite(m, { images: { untrusted: "javascript:alert(1)" }, fontDataUrl: "https://attacker.test/font.woff2", formAction: "https://attacker.test/collect" }));
    expect(doc.querySelector("h1")?.textContent).toBe(m.headline);
    expect(doc.querySelector("script, svg, img, form")).toBeNull();
    expect(Array.from(doc.querySelectorAll("*")).some(el => Array.from(el.attributes).some(a => a.name.startsWith("on")))).toBe(false);
  });

  it("handles no image, missing images, one-item layouts and reordered/removed sections honestly", () => {
    const m = { ...createSite("business", "Studio"), ...designPresets[1].settings, features: [{ title: "One", text: "Only one highlight." }], sections: ["contact", "features"] as SiteManifest["sections"] };
    const doc = parse(renderSite(m));
    expect(doc.querySelector(".hero")).toBeNull();
    expect(doc.querySelectorAll("main > section").item(0)?.id).toBe("contact");
    expect(doc.querySelector("img")).toBeNull();
    expect(doc.querySelector("form")).toBeNull();
    expect(doc.querySelector(".features")?.textContent).toContain("Only one highlight.");
  });
});
