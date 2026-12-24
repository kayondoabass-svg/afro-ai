import { describe, expect, it } from "vitest";
import {
  buildMindMapPosterPrompt,
  classifyDocumentArchetype,
  DocumentMarkdown,
  markdownToDocumentBody,
} from "./document-markdown";
import { render, screen } from "@testing-library/react";

describe("shared document Markdown renderer", () => {
  it("renders Markdown structure and escapes user/model HTML", () => {
    const html = markdownToDocumentBody([
      "# Study Guide",
      "A **clear** overview <script>alert(1)</script>",
      "- First point",
      "- Second point",
      "| Topic | Detail |",
      "| --- | --- |",
      "| Sound | Short a |",
      "> Remember to practise.",
    ].join("\n"));

    expect(html).toContain("<h1>Study Guide</h1>");
    expect(html).toContain("<strong>clear</strong>");
    expect(html).toContain("<ul><li>First point</li><li>Second point</li></ul>");
    expect(html).toContain("<table>");
    expect(html).toContain("<blockquote>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("**clear**");
  });

  it("turns box-drawing mind maps into safe SVG with a readable outline", () => {
    const markdown = [
      "# Phonics Letter A Mind Map",
      "Phonics Letter A",
      "├── Cat",
      "├── Ax",
      "└── Apple",
    ].join("\n");
    const html = markdownToDocumentBody(markdown);

    expect(html).toContain("<svg");
    expect(html).toContain("Phonics Letter A mind map");
    expect(html).toContain("<summary>Read the diagram as an outline</summary>");
    expect(html).toContain("<li>Cat</li>");
    expect(html).not.toMatch(/[├└│]/);

    render(<DocumentMarkdown text={markdown} />);
    expect(screen.getByRole("img", { name: "Phonics Letter A diagram" })).toBeInTheDocument();
    expect(screen.getByText("Read the diagram as an outline")).toBeInTheDocument();
  });

  it("classifies the five document layout archetypes", () => {
    expect(classifyDocumentArchetype("# Letter A mind map")).toBe("visual");
    expect(classifyDocumentArchetype("# Invoice")).toBe("business");
    expect(classifyDocumentArchetype("# Professional CV")).toBe("career");
    expect(classifyDocumentArchetype("# Presentation slides")).toBe("slides");
    expect(classifyDocumentArchetype("| Item | Qty |\n| --- | --- |")).toBe("table");
  });

  it("starts the quiz answer key on a separate printed page", () => {
    const html = markdownToDocumentBody("## Quiz\n\nFive questions.\n\n## Answer Key\n\n1. A");
    expect(html).toContain('<h2 class="answer-key">Answer Key</h2>');
  });

  it("keeps sub-points under their branch and builds a short poster prompt", () => {
    const md = "# Winter mind map\n\n## Weather\n- Snow\n- Frost\n\n## Clothes\n- Coat\n- Boots";
    const html = markdownToDocumentBody(md);
    expect(html.match(/<figure/g)).toHaveLength(1);
    expect(html).toContain("<li>Weather<ul><li>Snow</li><li>Frost</li></ul></li>");

    const nested = markdownToDocumentBody("# Mind map\n\n- Winter\n  - Weather\n    - Snow\n  - Clothes\n    - Coat");
    expect(nested).toContain("Winter — visual topic map");
    expect(nested).toContain("<li>Clothes<ul><li>Coat</li></ul></li>");

    expect(buildMindMapPosterPrompt(md)).toContain("Weather: Snow, Frost");
    expect(buildMindMapPosterPrompt("# Invoice")).toBeNull();
  });
});
