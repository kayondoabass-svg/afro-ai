import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { assertSafePlatformSourceRef, buildPlatformPublicCorpus } from "../platform-docs-corpus";
import { runOfflineGoldenEval, type GoldenQuestion } from "../../../../scripts/eval-rag-golden";

describe("platform-docs-corpus & 50-question golden RAG eval", () => {
  it("builds approved public docs from repo sources and rejects private /dashboard or /admin routes", () => {
    const corpus = buildPlatformPublicCorpus(process.cwd());
    expect(corpus.length).toBeGreaterThanOrEqual(12);
    for (const doc of corpus) {
      expect(doc.sourceRef.startsWith("https://afroaigroup.com/")).toBe(true);
      expect(doc.content.length).toBeGreaterThan(200);
      expect(doc.sourceRef).not.toMatch(/\/(dashboard|admin|console|shell|team)/i);
    }

    expect(() => assertSafePlatformSourceRef("https://afroaigroup.com/dashboard/auth")).toThrow("Private route");
    expect(() => assertSafePlatformSourceRef("https://afroaigroup.com/admin-command")).toThrow("Private route");
    expect(() => assertSafePlatformSourceRef("https://example.com/faq")).toThrow("afroaigroup.com");
  });

  it("achieves >= 80% Hit Rate@5 on the 50-question Afro AI golden dataset", () => {
    const datasetPath = path.join(process.cwd(), "eval", "rag-golden-50.json");
    const dataset: GoldenQuestion[] = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
    expect(dataset).toHaveLength(50);

    const summary = runOfflineGoldenEval(dataset, process.cwd());
    expect(summary.hitRateAt5).toBeGreaterThanOrEqual(0.8);
    expect(summary.mrr).toBeGreaterThanOrEqual(0.75);
  });
});
