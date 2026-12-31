// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { enhancePublicHtml, LLMS_TXT } from "../public-auth-docs";
import { publicSitemapEntries } from "../public-pages";
import { SEO_ARTICLES } from "../../client/src/data/seo-articles";

const index = readFileSync("client/index.html", "utf8");
const render = (path: string) => new JSDOM(enhancePublicHtml(index, path)).window.document;

describe("public pages without JavaScript", () => {
  it.each([
    ["/faq", "Afro AI frequently asked questions"],
    ["/pricing", "Afro AI pricing"],
    ["/about/", "About Afro AI"],
    ["/afro-auth", "Afro Auth — authentication for developers worldwide"],
    ...SEO_ARTICLES.map(a => [`/articles/${a.slug}`, a.title]),
  ])("%s serves its own content", (path, heading) => {
    const doc = render(path);
    expect(doc.querySelector("#root h1")?.textContent).toBe(heading);
    expect(doc.querySelector("noscript")).toBeNull();
    expect(doc.querySelector('[aria-label="Loading Afro AI"]')).toBeNull();
    expect(doc.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(doc.querySelector('script[type="module"]')).not.toBeNull();
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      expect(script.textContent).not.toContain("aggregateRating");
      expect(() => JSON.parse(script.textContent!)).not.toThrow();
    }
    expect(doc.querySelector("#root script")).toBeNull();
  });
  it("keeps prices literal and other routes unchanged", () => {
    expect(render("/pricing").querySelector("#root")?.textContent).toContain("US$29.90");
    expect(render("/dashboard").querySelector('[aria-label="Loading Afro AI"]')).not.toBeNull();
  });
  it("lists articles in the sitemap and claims mobile money only for Afro AI plans", () => {
    for (const a of SEO_ARTICLES) expect(publicSitemapEntries()).toContain(`/articles/${a.slug}</loc>`);
    expect(index).not.toMatch(/supports M-Pesa|Mobile money payments \(/i);
    expect(LLMS_TXT).not.toContain("No packaged VPS");
  });
});
