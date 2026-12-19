/**
 * Off-VPS Golden RAG Evaluation Runner (50-question benchmark).
 *
 * Designed to run locally or in GitHub Actions — NEVER on the production droplet.
 * Reports retrieval metrics (Hit Rate@5, MRR, factual coverage) cleanly.
 *
 * Usage:
 *   ./node_modules/.bin/tsx scripts/eval-rag-golden.ts --mode=offline
 *   ./node_modules/.bin/tsx scripts/eval-rag-golden.ts --mode=live
 */
import fs from "fs";
import path from "path";
import { buildPlatformPublicCorpus } from "../artifacts/api-server/src/platform-docs-corpus";
import { chunkText } from "../artifacts/api-server/src/knowledge";

export interface GoldenQuestion {
  id: string;
  category: string;
  question: string;
  expectedSourceKeywords: string[];
  mustContainAny: string[];
}

export interface EvalSummary {
  mode: "offline" | "live";
  total: number;
  hitsAt5: number;
  hitRateAt5: number;
  mrr: number;
  factCoverage: number;
  misses: Array<{ id: string; question: string; topTitles: string[] }>;
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "what", "when",
  "where", "which", "your", "about", "into", "does", "can", "will", "how", "why",
  "are", "was", "were", "has", "had", "not", "but", "you", "our", "all", "any",
  "afro", "there", "their", "they", "them", "been", "being", "also", "more",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9./_-]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

/** Deterministic offline corpus scorer (zero API cost — suitable for CI & local tests). */
export function runOfflineGoldenEval(
  dataset: GoldenQuestion[],
  repoRoot = process.cwd(),
): EvalSummary {
  const corpus = buildPlatformPublicCorpus(repoRoot);
  const indexedChunks = corpus.flatMap((doc) =>
    chunkText(doc.content).map((content, idx) => ({
      title: doc.title,
      sourceRef: doc.sourceRef,
      chunkIndex: idx,
      content,
      haystack: `${doc.title}\n${doc.sourceRef}\n${content}`.toLowerCase(),
      tokens: new Set(tokenize(`${doc.title} ${content}`)),
    })),
  );

  let hitsAt5 = 0;
  let reciprocalRankSum = 0;
  let factsPassed = 0;
  const misses: EvalSummary["misses"] = [];

  for (const q of dataset) {
    const qTokens = tokenize(q.question);
    const ranked = indexedChunks
      .map((chunk) => {
        let overlap = 0;
        for (const t of qTokens) {
          if (chunk.tokens.has(t) || chunk.haystack.includes(t)) overlap++;
        }
        const score = qTokens.length > 0 ? overlap / qTokens.length : 0;
        return { chunk, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    const firstHitIdx = ranked.findIndex(({ chunk }) => {
      const titleLower = `${chunk.title} ${chunk.sourceRef}`.toLowerCase();
      const sourceMatch = q.expectedSourceKeywords.some((kw) => titleLower.includes(kw.toLowerCase()));
      const factMatch = q.mustContainAny.some((kw) => chunk.haystack.includes(kw.toLowerCase()));
      return sourceMatch && factMatch;
    });

    const anyFactHit = ranked.some(({ chunk }) =>
      q.mustContainAny.some((kw) => chunk.haystack.includes(kw.toLowerCase())),
    );
    if (anyFactHit) factsPassed++;

    if (firstHitIdx >= 0) {
      hitsAt5++;
      reciprocalRankSum += 1 / (firstHitIdx + 1);
    } else {
      misses.push({
        id: q.id,
        question: q.question,
        topTitles: ranked.slice(0, 3).map((r) => `${r.chunk.title} (${r.score.toFixed(2)})`),
      });
    }
  }

  return {
    mode: "offline",
    total: dataset.length,
    hitsAt5,
    hitRateAt5: dataset.length ? Math.round((hitsAt5 / dataset.length) * 1000) / 1000 : 0,
    mrr: dataset.length ? Math.round((reciprocalRankSum / dataset.length) * 1000) / 1000 : 0,
    factCoverage: dataset.length ? Math.round((factsPassed / dataset.length) * 1000) / 1000 : 0,
    misses,
  };
}

async function runLiveGoldenEval(dataset: GoldenQuestion[]): Promise<EvalSummary> {
  const { retrieveKnowledgeWithDiagnostics } = await import("../artifacts/api-server/src/knowledge");
  let hitsAt5 = 0;
  let reciprocalRankSum = 0;
  let factsPassed = 0;
  const misses: EvalSummary["misses"] = [];

  for (const q of dataset) {
    const diag = await retrieveKnowledgeWithDiagnostics("__eval__", q.question, {
      topK: 5,
      minScore: 0.25,
      includePlatformPublic: true,
    });
    const firstHitIdx = diag.chunks.findIndex((c) => {
      const titleLower = `${c.title} ${c.sourceLabel}`.toLowerCase();
      const contentLower = c.content.toLowerCase();
      return (
        q.expectedSourceKeywords.some((kw) => titleLower.includes(kw.toLowerCase())) &&
        q.mustContainAny.some((kw) => contentLower.includes(kw.toLowerCase()))
      );
    });
    if (diag.chunks.some((c) => q.mustContainAny.some((kw) => c.content.toLowerCase().includes(kw.toLowerCase())))) {
      factsPassed++;
    }
    if (firstHitIdx >= 0) {
      hitsAt5++;
      reciprocalRankSum += 1 / (firstHitIdx + 1);
    } else {
      misses.push({
        id: q.id,
        question: q.question,
        topTitles: diag.chunks.slice(0, 3).map((c) => `${c.title} (${c.score.toFixed(2)})`),
      });
    }
  }

  return {
    mode: "live",
    total: dataset.length,
    hitsAt5,
    hitRateAt5: dataset.length ? Math.round((hitsAt5 / dataset.length) * 1000) / 1000 : 0,
    mrr: dataset.length ? Math.round((reciprocalRankSum / dataset.length) * 1000) / 1000 : 0,
    factCoverage: dataset.length ? Math.round((factsPassed / dataset.length) * 1000) / 1000 : 0,
    misses,
  };
}

if (process.argv[1] && process.argv[1].endsWith("eval-rag-golden.ts")) {
  const modeArg = process.argv.find((a) => a.startsWith("--mode="))?.split("=")[1] || "offline";
  const datasetPath = path.join(process.cwd(), "eval", "rag-golden-50.json");
  const dataset: GoldenQuestion[] = JSON.parse(fs.readFileSync(datasetPath, "utf8"));

  const run = modeArg === "live" ? runLiveGoldenEval(dataset) : Promise.resolve(runOfflineGoldenEval(dataset));
  run
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      if (summary.hitRateAt5 < 0.8) {
        console.error(`[eval-rag-golden] Hit Rate@5 (${summary.hitRateAt5}) below 0.80 threshold.`);
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error("[eval-rag-golden] Fatal error:", err);
      process.exit(1);
    });
}
