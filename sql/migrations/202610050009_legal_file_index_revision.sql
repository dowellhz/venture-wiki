ALTER TABLE legal_files
  ADD COLUMN IF NOT EXISTS index_revision TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS legal_files_index_revision_idx
  ON legal_files (indexing_status, index_revision, updated_at DESC);
