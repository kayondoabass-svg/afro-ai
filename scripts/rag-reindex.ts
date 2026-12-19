/**
 * One-time RAG re-index & stale-Q&A-embedding reset script.
 *
 * Run after pinning EMBED_PROVIDER (and optional EMBED_DIMENSIONS) in
 * /srv/afro-ai/shared/.env and applying scripts/rag-schema-migrate.sql:
 *
 *   pnpm exec tsx scripts/rag-reindex.ts
 */
import { db } from "../artifacts/api-server/src/db";
import { chatbotQas, knowledgeDocuments } from "../shared/schema";
import { activeEmbeddingModel, hasEmbeddingProvider } from "../artifacts/api-server/src/embeddings";
import { ingestDocument } from "../artifacts/api-server/src/knowledge";
import { isNull, ne, or } from "drizzle-orm";

async function main() {
  if (!hasEmbeddingProvider()) {
    console.error("[rag-reindex] No embedding provider configured. Set EMBED_PROVIDER and its API key first.");
    process.exit(1);
  }
  const model = activeEmbeddingModel();
  console.log(`[rag-reindex] Active embedding model: ${model}`);

  const docs = await db.select().from(knowledgeDocuments);
  console.log(`[rag-reindex] Found ${docs.length} knowledge_documents to re-index.`);

  let ok = 0;
  let failed = 0;
  for (const doc of docs) {
    const result = await ingestDocument(doc, { force: true });
    if (result.model) {
      ok++;
      console.log(`[rag-reindex] doc #${doc.id} ("${doc.title}") -> ${result.chunkCount} chunks (${result.model})`);
    } else {
      failed++;
      console.warn(`[rag-reindex] doc #${doc.id} ("${doc.title}") FAILED — existing chunks preserved if any.`);
    }
  }

  const cleared = await db
    .update(chatbotQas)
    .set({ embedding: null, embeddingModel: null, updatedAt: new Date() })
    .where(or(isNull(chatbotQas.embeddingModel), ne(chatbotQas.embeddingModel, model)))
    .returning({ id: chatbotQas.id });

  console.log(`[rag-reindex] Done. Docs ok=${ok}, failed=${failed}. Cleared ${cleared.length} stale chatbot_qas embeddings (will lazily re-embed with ${model}).`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("[rag-reindex] Fatal error:", err);
  process.exit(1);
});
