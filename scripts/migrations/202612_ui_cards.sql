-- Additive Task #201 migration: media_jobs metadata columns + extensible ui_cards table.
-- Safe to run repeatedly on existing databases (no destructive operations, no rigid kind CHECK).

ALTER TABLE media_jobs
  ADD COLUMN IF NOT EXISTS aspect_ratio varchar(16) DEFAULT '1:1',
  ADD COLUMN IF NOT EXISTS parent_job_id varchar,
  ADD COLUMN IF NOT EXISTS alt_text text,
  ADD COLUMN IF NOT EXISTS brand_domain text,
  ADD COLUMN IF NOT EXISTS model_used varchar(80);

CREATE INDEX IF NOT EXISTS media_jobs_parent_idx ON media_jobs (parent_job_id);

CREATE TABLE IF NOT EXISTS ui_cards (
  id varchar(64) PRIMARY KEY,
  user_id varchar(128) NOT NULL,
  conversation_id integer NOT NULL,
  kind varchar(32) NOT NULL,
  status varchar(24) NOT NULL,
  media_job_id varchar(64),
  payload jsonb NOT NULL,
  error text,
  idempotency_key varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ui_cards_conv_idx ON ui_cards (user_id, conversation_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS ui_cards_idem_uq ON ui_cards (user_id, idempotency_key);
