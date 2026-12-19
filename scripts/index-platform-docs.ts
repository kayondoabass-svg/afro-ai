/**
 * Repo-sourced platform_public RAG indexer.
 *
 * Indexes Afro AI's approved public documentation (all 47 FAQs, cleaned README,
 * and public product guides) directly into `knowledge_documents` with
 * `scope = 'platform_public'` and `approved = true`.
 *
 * Never scrapes client-side SPA shells and never indexes private `/dashboard/*` routes.
 * Skips unchanged documents automatically via SHA-256 contentHash + active embeddingModel.
 *
 * Usage:
 *   ./node_modules/.bin/tsx scripts/index-platform-docs.ts --dry-run
 *   ./node_modules/.bin/tsx scripts/index-platform-docs.ts
 *   ./node_modules/.bin/tsx scripts/index-platform-docs.ts --force
 */
import { and, eq } from "drizzle-orm";
import { db } from "../artifacts/api-server/src/db";
import { knowledgeDocuments, users } from "../shared/schema";
import { activeEmbeddingModel, hasEmbeddingProvider } from "../artifacts/api-server/src/embeddings";
import { ingestDocument } from "../artifacts/api-server/src/knowledge";
import { buildPlatformPublicCorpus } from "../artifacts/api-server/src/platform-docs-corpus";

async function resolveOwnerUserId(): Promise<string> {
  if (process.env.PLATFORM_KB_USER_ID?.trim()) {
    return process.env.PLATFORM_KB_USER_ID.trim();
  }
  const founderEmail = (process.env.FOUNDER_EMAIL || "kayondoabass@gmail.com").trim().toLowerCase();
  const [founder] = await db.select({ id: users.id }).from(users).where(eq(users.email, founderEmail)).limit(1);
  if (founder?.id) return founder.id;
  const [anyUser] = await db.select({ id: users.id }).from(users).limit(1);
  if (anyUser?.id) return anyUser.id;
  throw new Error("No user found in users table to own platform_public documents. Set PLATFORM_KB_USER_ID.");
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const force = process.argv.includes("--force");
  const docs = buildPlatformPublicCorpus(process.cwd());

  console.log(`[index-platform-docs] Prepared ${docs.length} approved platform_public documents.`);
  if (dryRun) {
    for (const d of docs) {
      console.log(`  - ${d.title} (${d.sourceRef}) — ${d.content.length} chars`);
    }
    return;
  }

  if (!hasEmbeddingProvider()) {
    console.error("[index-platform-docs] No embedding provider configured. Set EMBED_PROVIDER and its API key.");
    process.exit(1);
  }

  const model = activeEmbeddingModel();
  const ownerUserId = await resolveOwnerUserId();
  console.log(`[index-platform-docs] Active embedding model: ${model}, owner userId: ${ownerUserId}`);

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const spec of docs) {
    const [existing] = await db
      .select()
      .from(knowledgeDocuments)
      .where(
        and(
          eq(knowledgeDocuments.scope, "platform_public"),
          eq(knowledgeDocuments.sourceRef, spec.sourceRef),
        ),
      )
      .limit(1);

    let row = existing;
    if (!row) {
      const [inserted] = await db
        .insert(knowledgeDocuments)
        .values({
          userId: ownerUserId,
          scope: "platform_public",
          approved: true,
          title: spec.title,
          sourceType: "text",
          sourceRef: spec.sourceRef,
          content: spec.content,
          status: "processing",
          charCount: spec.content.length,
        } as any)
        .returning();
      row = inserted;
      created++;
    } else if (row.content !== spec.content || row.title !== spec.title || !row.approved) {
      const [patched] = await db
        .update(knowledgeDocuments)
        .set({
          title: spec.title,
          content: spec.content,
          approved: true,
          charCount: spec.content.length,
          updatedAt: new Date(),
        })
        .where(eq(knowledgeDocuments.id, row.id))
        .returning();
      row = patched;
      updated++;
    }

    const res = await ingestDocument(row, { force });
    if (res.model === null) {
      failed++;
      console.error(`[index-platform-docs] FAILED: ${spec.title} (doc #${row.id})`);
    } else if (res.skipped) {
      skipped++;
      console.log(`[index-platform-docs] SKIPPED (unchanged): ${spec.title} (${res.chunkCount} chunks)`);
    } else {
      console.log(`[index-platform-docs] INDEXED: ${spec.title} -> ${res.chunkCount} chunks (${res.model})`);
    }
  }

  console.log(
    `[index-platform-docs] Done. total=${docs.length}, created=${created}, updated=${updated}, skipped=${skipped}, failed=${failed}`,
  );
  if (failed > 0) process.exit(1);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[index-platform-docs] Fatal error:", err);
    process.exit(1);
  });
