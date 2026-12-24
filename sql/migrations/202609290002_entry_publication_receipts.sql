-- Retained independently of jobs, drafts and entries: deletion must not permit replay.
CREATE TABLE IF NOT EXISTS wiki_entry_publication_receipts (
  draft_id TEXT PRIMARY KEY,
  input_hash TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS wiki_jobs_publication_draft_idx
  ON wiki_jobs ((payload->'event'->>'draftId'))
  WHERE job_type='entry-publication-effects';
