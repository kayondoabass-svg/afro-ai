import { describe, it, expect } from "vitest";
import {
  extractDocumentTitle,
  extractCsvFromMarkdown,
  markdownToCleanDocumentHtml,
} from "./document-export-bar";

describe("DocumentExportBar utilities", () => {
  it("extracts a clean filename slug from the first Markdown heading", () => {
    expect(extractDocumentTitle("# Kayondo Abass — English Teacher CV\n\n## Summary")).toBe(
      "kayondo-abass-english-teacher-cv",
    );
    expect(extractDocumentTitle("Plain text without heading", "Document · CV")).toBe("document-cv");
  });

  it("converts Markdown CV to print-ready A4 HTML and escapes XSS payloads", () => {
    const md = [
      "# Kayondo Abass",
      "## Summary",
      "Experienced **English Teacher** <script>alert(1)</script>",
      "- Taught 200+ students",
      "- Improved pass rate by *18%*",
    ].join("\n");
    const html = markdownToCleanDocumentHtml(md, "CV");
    expect(html).toContain("@page { size: A4; margin: 18mm; }");
    expect(html).toContain("<h1>Kayondo Abass</h1>");
    expect(html).toContain("<strong>English Teacher</strong>");
    expect(html).toContain("<em>18%</em>");
    expect(html).toContain("<li>Taught 200+ students</li>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("extracts CSV from a Markdown table or fenced csv block", () => {
    const mdTable = [
      "| Item | Qty | Price |",
      "| --- | --- | --- |",
      "| Sugar, 1kg | 2 | 4500 |",
      "| Tea | 1 | 2000 |",
    ].join("\n");
    expect(extractCsvFromMarkdown(mdTable)).toBe('Item,Qty,Price\n"Sugar, 1kg",2,4500\nTea,1,2000');

    const fenced = "```csv\nName,Score\nAlice,95\n```";
    expect(extractCsvFromMarkdown(fenced)).toBe("Name,Score\nAlice,95");

    expect(extractCsvFromMarkdown("# Just a CV\nNo tables here.")).toBeNull();
  });
});
