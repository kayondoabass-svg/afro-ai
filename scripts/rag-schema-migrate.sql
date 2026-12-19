-- Safe additive PostgreSQL migration for RAG schema hardening (Task #193).
-- Run the duplicate check FIRST and confirm it returns 0 rows before applying:
--
--   SELECT document_id, chunk_index, COUNT(*)
--   FROM knowledge_chunks
--   GROUP BY document_id, chunk_index
--   HAVING COUNT(*) > 1;

ALTER TABLE chatbot_qas
  ADD COLUMN IF NOT EXISTS embedding_model varchar(64);

CREATE INDEX IF NOT EXISTS chatbot_qas_widget_idx
  ON chatbot_qas (widget_id);

ALTER TABLE knowledge_documents
  ADD COLUMN IF NOT EXISTS scope varchar(24) NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS approved boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS content_hash varchar(64);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_documents_scope_check'
  ) THEN
    ALTER TABLE knowledge_documents
      ADD CONSTRAINT knowledge_documents_scope_check
      CHECK (scope IN ('user', 'platform_public', 'internal'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS knowledge_documents_scope_idx
  ON knowledge_documents (scope, approved, status);

CREATE INDEX IF NOT EXISTS knowledge_chunks_user_model_idx
  ON knowledge_chunks (user_id, embedding_model);

CREATE UNIQUE INDEX IF NOT EXISTS knowledge_chunks_doc_chunk_idx
  ON knowledge_chunks (document_id, chunk_index);
