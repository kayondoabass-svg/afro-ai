import { describe, it, expect } from "vitest";
import { createSite } from "@shared/site-harness/catalog";
import { renderSite } from "@shared/site-harness/render";
import { moveItem, parseSseChunk, parseManifest, newPostId, isConflict, validateDraft, sameManifest } from "./template-builder";

describe("template builder helpers", () => {
  it("recognizes a saved manifest after optional fields are reordered by validation", () => {
    const draft = { ...createSite("restaurant", "Harbor Kitchen"), formId: 9, accent: "#123456" };
    const confirmed = parseManifest(JSON.stringify(draft));
    expect(confirmed).not.toBeNull();
    expect(sameManifest(draft, confirmed)).toBe(true);
    expect(sameManifest({ ...draft, headline: "Unsaved headline" }, confirmed)).toBe(false);
    expect(sameManifest({ ...draft, sections: [...draft.sections].reverse() }, confirmed)).toBe(false);
    expect(sameManifest(null, null)).toBe(true);
    expect(sameManifest(draft, null)).toBe(false);
  });
  it("reorders without mutating", () => {
    const src = ["a", "b", "c"];
    expect(moveItem(src, 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(src, 0, -1)).toEqual(src);
    expect(src).toEqual(["a", "b", "c"]);
  });
  it("parses SSE across partial chunks and never invents success", () => {
    const a = parseSseChunk('data: {"type":"step","step":"x"}\ndata: {"type":"res');
    expect(a.events).toHaveLength(1);
    const b = parseSseChunk(a.rest + 'ult","url":"https://s.example"}\n');
    expect(b.events).toEqual([{ type: "result", url: "https://s.example" }]);
    expect(parseSseChunk('data: {"type":"result"}\n').events).toEqual([]);
  });
  it("round-trips manifests and rejects invalid json", () => {
    const m = createSite("business", "Kampala Tailors");
    expect(parseManifest(JSON.stringify(m))).toEqual(m);
    expect(parseManifest("{bad")).toBeNull();
    expect(validateDraft({ ...m, headline: "" }).length).toBeGreaterThan(0);
  });
  it("creates unique article ids and detects conflicts", () => {
    expect(newPostId([{ id: "article-2" }, { id: "x" }])).toBe("article-3");
    expect(isConflict({ status: 409 })).toBe(true);
  });
  it("local render escapes user content and contains no scripts", () => {
    const m = { ...createSite("business", "A"), headline: "<script>x</script>" };
    const html = renderSite(m);
    expect(html).not.toContain("<script>");
  });
});
