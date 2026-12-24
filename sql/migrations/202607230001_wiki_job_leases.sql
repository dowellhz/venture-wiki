ALTER TABLE wiki_jobs
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS outcome TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS wiki_jobs_lease_expiry_idx
  ON wiki_jobs(status, lease_expires_at)
  WHERE status = 'running';
