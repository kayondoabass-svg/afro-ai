import { describe, expect, it } from "vitest";
import { createSite, createStarter, siteManifestSchema } from "@shared/site-harness/catalog";
import { renderSite } from "@shared/site-harness/render";
import { fullPlusCode, isShortPlusCode } from "@shared/plus-code";
import { validateTemplateSuggestion } from "./proposal";

const site = createSite("business", "Kampala Crafts");
describe("website Plus Codes", () => {
  it("saves full codes in uppercase and leaves older sites unchanged", () => {
    expect(siteManifestSchema.parse({ ...site, plusCode: " 8fvc9g8f+6x " }).plusCode).toBe("8FVC9G8F+6X");
    expect(siteManifestSchema.parse(site)).not.toHaveProperty("plusCode");
    expect(renderSite(site)).not.toContain("Plus Code");
  });
  it.each(["9G8F+6X", "hello", "8FVC9G8F6X", "ZZZZZZZZ+ZZ", '<script>"+', "javascript:alert(1)"])("rejects %s", code => {
    expect(siteManifestSchema.safeParse({ ...site, plusCode: code }).success).toBe(false);
  });
  it("completes a short code only with a usable reference point", () => {
    expect(isShortPlusCode("9G8F+6X")).toBe(true);
    expect(fullPlusCode("9G8F+6X", "47.4", "8.6")).toBe("8FVC9G8F+6X");
    expect(fullPlusCode("9G8F+6X", "", "8.6")).toBeNull();
    expect(fullPlusCode("9G8F+6X", "95", "8.6")).toBeNull();
    expect(fullPlusCode("9G8F+6X", "47.4", "abc")).toBeNull();
  });
  it("links to the map safely in both render styles", () => {
    for (const manifest of [site, createStarter("restaurant", "Harbor")]) {
      expect(renderSite({ ...manifest, plusCode: "8FVC9G8F+6X" }))
        .toContain('href="https://plus.codes/8FVC9G8F%2B6X" target="_blank" rel="noopener noreferrer">8FVC9G8F+6X</a>');
    }
  });
  it("does not let an AI suggestion invent or move a location", () => {
    expect(() => validateTemplateSuggestion(JSON.stringify({ ...site, plusCode: "8FVC9G8F+6X" }), site)).toThrow();
  });
});
