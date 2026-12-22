import { Fragment, type ReactNode } from "react";
import { renderSafeInlineMarkdown } from "@/lib/chat-markdown-inline";

export type DocumentArchetype = "visual" | "business" | "career" | "slides" | "table";

type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; rows: string[][] }
  | { type: "quote"; text: string }
  | { type: "code"; text: string }
  | { type: "rule" }
  | { type: "diagram"; root: string; branches: string[] };

const TREE_LINE = /^\s*(?:[├└]──|[+`]--|\\--)\s*(.+?)\s*$/;

export function classifyDocumentArchetype(content: string, label = ""): DocumentArchetype {
  const hint = `${label}\n${content.slice(0, 1600)}`.toLowerCase();
  if (/\b(mind[\s-]?map|flow[\s-]?chart|organi[sz]ation chart|timeline|concept map|diagram|worksheet|lesson plan|quiz|study guide|flash ?cards?)\b/.test(hint)) return "visual";
  if (/\b(slides?|pptx?|presentation|speaker notes|event schedule|agenda)\b/.test(hint)) return "slides";
  if (/\b(resume|résumé|curriculum vitae|\bcv\b|cover letter|recommendation letter|professional bio)\b/.test(hint)) return "career";
  if (/\b(budget|inventory|itinerary|roster|expense tracker|spreadsheet|csv|table)\b/.test(hint) || /^\s*\|.+\|\s*$/m.test(content)) return "table";
  return "business";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inlineHtml(text: string): string {
  let value = escapeHtml(text);
  value = value.replace(/`([^`]+)`/g, "<code>$1</code>");
  value = value.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  value = value.replace(/__(.+?)__/g, "<strong>$1</strong>");
  value = value.replace(/\*(.+?)\*/g, "<em>$1</em>");
  value = value.replace(/_(.+?)_/g, "<em>$1</em>");
  return value;
}

function inlineReact(text: string): ReactNode[] {
  return renderSafeInlineMarkdown(text, {
    strongClassName: "font-semibold",
    emClassName: "italic",
    codeClassName: "rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]",
    linkClassName: "break-all text-primary underline underline-offset-2",
  });
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function parseAsciiDiagram(lines: string[]): MarkdownBlock | null {
  const branchLines = lines.filter((line) => TREE_LINE.test(line));
  if (branchLines.length < 2) return null;
  const firstBranch = lines.findIndex((line) => TREE_LINE.test(line));
  const root = lines.slice(0, firstBranch).map((line) => line.trim()).filter(Boolean).at(-1) || "Main idea";
  const branches = branchLines.map((line) => line.match(TREE_LINE)?.[1]?.trim() || "").filter(Boolean).slice(0, 8);
  return branches.length ? { type: "diagram", root: root.replace(/^#+\s*/, ""), branches } : null;
}

function parseBlocks(markdown: string): MarkdownBlock[] {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }

    if (/^```/.test(trimmed)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) code.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    const treeGroup: string[] = [];
    let treeEnd = i;
    while (treeEnd < lines.length && (TREE_LINE.test(lines[treeEnd]) || (!lines[treeEnd].trim() && treeGroup.length))) {
      treeGroup.push(lines[treeEnd]);
      treeEnd++;
    }
    const diagram = parseAsciiDiagram(treeGroup);
    if (diagram) {
      blocks.push(diagram);
      i = treeEnd;
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }

    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
      blocks.push({ type: "rule" });
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ type: "quote", text: quote.join("\n") });
      continue;
    }

    if (trimmed.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const rows = [splitTableRow(lines[i])];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(splitTableRow(lines[i++]));
      blocks.push({ type: "table", rows });
      continue;
    }

    const listMatch = trimmed.match(/^([-*+]|\d+[.)])\s+(.+)$/);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1]);
      const items: string[] = [];
      while (i < lines.length) {
        const item = lines[i].trim().match(/^([-*+]|\d+[.)])\s+(.+)$/);
        if (!item || /^\d/.test(item[1]) !== ordered) break;
        items.push(item[2]);
        i++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraph = [trimmed];
    i++;
    while (i < lines.length && lines[i].trim() &&
      !/^(#{1,6})\s+/.test(lines[i].trim()) &&
      !/^```/.test(lines[i].trim()) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^(?:---+|___+|\*\*\*+)$/.test(lines[i].trim()) &&
      !(lines[i].trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) &&
      !/^([-*+]|\d+[.)])\s+/.test(lines[i].trim()) &&
      !TREE_LINE.test(lines[i])) {
      paragraph.push(lines[i++].trim());
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }

  // If the document is explicitly a mind map, render its top-level list as a diagram.
  const firstHeading = blocks.find((block): block is Extract<MarkdownBlock, { type: "heading" }> => block.type === "heading");
  const explicitlyVisual = /\b(mind[\s-]?map|concept map|flow[\s-]?chart)\b/i.test(`${firstHeading?.text || ""}\n${markdown.slice(0, 240)}`);
  const firstListIndex = blocks.findIndex((block) => block.type === "list");
  if (explicitlyVisual && firstListIndex >= 0) {
    const list = blocks[firstListIndex];
    if (list.type === "list" && list.items.length >= 2) {
      blocks[firstListIndex] = {
        type: "diagram",
        root: firstHeading?.text || "Main idea",
        branches: list.items.slice(0, 8),
      };
    }
  }
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (block.type !== "diagram" || block.root !== "Main idea") continue;
    const priorHeading = blocks.slice(0, index).reverse().find((item) => item.type === "heading");
    const priorShortParagraph = blocks.slice(0, index).reverse().find(
      (item) => item.type === "paragraph" && item.text.length <= 80,
    );
    if (priorHeading?.type === "heading") block.root = priorHeading.text;
    else if (priorShortParagraph?.type === "paragraph") block.root = priorShortParagraph.text;
  }
  return blocks;
}

const BRANCH_COLORS = ["#bd8a18", "#0f766e", "#2563eb", "#9333ea", "#c2410c", "#15803d", "#be123c", "#475569"];

function wrapSvgText(label: string, x: number, y: number, maxChars: number): string {
  const words = label.split(/\s+/);
  const rows: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && `${current} ${word}`.length > maxChars) {
      rows.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) rows.push(current);
  return rows.slice(0, 3).map((row, index) =>
    `<tspan x="${x}" dy="${index === 0 ? 0 : 17}">${escapeHtml(row)}</tspan>`,
  ).join("");
}

function diagramSvg(root: string, branches: string[]): string {
  const shown = branches.slice(0, 8);
  const width = 880;
  const centerX = width / 2;
  const rootY = 34;
  const rootW = 230;
  const rootH = 58;
  const columns = Math.min(4, shown.length);
  const rows = Math.ceil(shown.length / columns);
  const rowGap = 108;
  const top = 156;
  const cellW = width / columns;
  const boxW = Math.min(180, cellW - 16);
  const boxH = 66;
  const height = top + rows * rowGap;
  const lines: string[] = [];
  const boxes: string[] = [];

  shown.forEach((branch, index) => {
    const row = Math.floor(index / columns);
    const col = index % columns;
    const x = cellW * col + cellW / 2;
    const y = top + row * rowGap;
    const color = BRANCH_COLORS[index % BRANCH_COLORS.length];
    lines.push(`<path d="M ${centerX} ${rootY + rootH} C ${centerX} ${rootY + rootH + 40}, ${x} ${y - 34}, ${x} ${y}" fill="none" stroke="${color}" stroke-width="3" opacity=".75"/>`);
    boxes.push(`<g><rect x="${x - boxW / 2}" y="${y}" width="${boxW}" height="${boxH}" rx="14" fill="#fff" stroke="${color}" stroke-width="2"/><text x="${x}" y="${y + 25}" text-anchor="middle" fill="#1f2937" font-size="14" font-weight="600">${wrapSvgText(branch, x, y + 25, 20)}</text></g>`);
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="diagram-title diagram-desc" viewBox="0 0 ${width} ${height}" class="document-diagram"><title id="diagram-title">${escapeHtml(root)} mind map</title><desc id="diagram-desc">A central topic connected to ${shown.length} branches. An accessible text outline follows the diagram.</desc><rect width="${width}" height="${height}" rx="18" fill="#faf9f6"/>${lines.join("")}<rect x="${centerX - rootW / 2}" y="${rootY}" width="${rootW}" height="${rootH}" rx="18" fill="#302819" stroke="#bd8a18" stroke-width="2"/><text x="${centerX}" y="${rootY + 35}" text-anchor="middle" fill="#fff" font-size="17" font-weight="700">${wrapSvgText(root, centerX, rootY + 35, 26)}</text>${boxes.join("")}</svg>`;
}

function diagramHtml(block: Extract<MarkdownBlock, { type: "diagram" }>): string {
  return `<figure class="diagram-block">${diagramSvg(block.root, block.branches)}<figcaption>${escapeHtml(block.root)} — visual topic map</figcaption><details><summary>Read the diagram as an outline</summary><ul>${block.branches.map((branch) => `<li>${inlineHtml(branch)}</li>`).join("")}</ul></details></figure>`;
}

function markdownBlocksToHtml(blocks: MarkdownBlock[]): string {
  return blocks.map((block) => {
    switch (block.type) {
      case "heading": {
        const level = Math.min(3, Math.max(1, block.level));
        const answerKey = /\banswer\s+key\b/i.test(block.text) ? ' class="answer-key"' : "";
        return `<h${level}${answerKey}>${inlineHtml(block.text)}</h${level}>`;
      }
      case "paragraph": return `<p>${inlineHtml(block.text)}</p>`;
      case "list": return `<${block.ordered ? "ol" : "ul"}>${block.items.map((item) => `<li>${inlineHtml(item)}</li>`).join("")}</${block.ordered ? "ol" : "ul"}>`;
      case "table": {
        const [head, ...body] = block.rows;
        return `<table><thead><tr>${head.map((cell) => `<th>${inlineHtml(cell)}</th>`).join("")}</tr></thead><tbody>${body.map((row) => `<tr>${head.map((_, index) => `<td>${inlineHtml(row[index] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      }
      case "quote": return `<blockquote>${block.text.split("\n").map(inlineHtml).join("<br/>")}</blockquote>`;
      case "code": return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
      case "rule": return "<hr/>";
      case "diagram": return diagramHtml(block);
    }
  }).join("\n");
}

export function markdownToDocumentBody(markdown: string): string {
  return markdownBlocksToHtml(parseBlocks(markdown));
}

export function markdownToReadableText(markdown: string): string {
  return markdown
    .replace(/^\s*[├└]──\s*/gm, "• ")
    .replace(/^\s*[│|]\s*/gm, "")
    .replace(/^\s*[+|][-+|]+\s*/gm, "• ")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

export function DocumentMarkdown({ text, className }: { text: string; className?: string }) {
  const blocks = parseBlocks(text);
  const nodes: ReactNode[] = blocks.map((block, index) => {
    switch (block.type) {
      case "heading": {
        const Tag = (`h${Math.min(3, Math.max(1, block.level + 1))}`) as "h2" | "h3" | "h4";
        return <Tag key={index} className="mt-4 mb-2 font-semibold tracking-tight text-foreground">{inlineReact(block.text)}</Tag>;
      }
      case "paragraph": return <p key={index} className="whitespace-pre-wrap break-words">{inlineReact(block.text)}</p>;
      case "list": {
        const Tag = block.ordered ? "ol" : "ul";
        return <Tag key={index} className={`${block.ordered ? "list-decimal" : "list-disc"} my-2 space-y-1 pl-6`}>
          {block.items.map((item, itemIndex) => <li key={itemIndex}>{inlineReact(item)}</li>)}
        </Tag>;
      }
      case "table": return <div key={index} className="my-3 max-w-full overflow-x-auto rounded-lg border">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="bg-muted"><tr>{block.rows[0].map((cell, cellIndex) => <th key={cellIndex} className="border-b px-3 py-2 font-semibold">{inlineReact(cell)}</th>)}</tr></thead>
          <tbody>{block.rows.slice(1).map((row, rowIndex) => <tr key={rowIndex} className="odd:bg-background even:bg-muted/40">{block.rows[0].map((_, cellIndex) => <td key={cellIndex} className="border-b px-3 py-2 align-top">{inlineReact(row[cellIndex] || "")}</td>)}</tr>)}</tbody>
        </table>
      </div>;
      case "quote": return <blockquote key={index} className="my-2 border-l-2 border-primary bg-muted/40 px-3 py-2">{inlineReact(block.text)}</blockquote>;
      case "code": return <pre key={index} className="my-2 max-w-full overflow-x-auto rounded-md bg-muted p-3 text-xs"><code>{block.text}</code></pre>;
      case "rule": return <hr key={index} className="my-3 border-border" />;
      case "diagram": return <figure key={index} className="my-4 space-y-2">
        <div className="max-w-full overflow-x-auto rounded-xl border bg-muted/20" role="img" aria-label={`${block.root} diagram`}>
          <div className="min-w-[540px]" dangerouslySetInnerHTML={{ __html: diagramSvg(block.root, block.branches) }} />
        </div>
        <details className="rounded-lg border px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">Read the diagram as an outline</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">{block.branches.map((branch, branchIndex) => <li key={branchIndex}>{branch}</li>)}</ul>
        </details>
      </figure>;
    }
  });
  return <div className={className || "space-y-2 text-sm leading-relaxed"}>{nodes.map((node, index) => <Fragment key={index}>{node}</Fragment>)}</div>;
}

export function documentArchetypeClass(archetype: DocumentArchetype): string {
  return `document-${archetype}`;
}
