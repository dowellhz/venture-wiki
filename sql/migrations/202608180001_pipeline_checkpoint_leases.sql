ALTER TABLE wiki_pipeline_stage_checkpoints
  ADD COLUMN IF NOT EXISTS lease_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS wiki_pipeline_stage_checkpoints_lease_idx
  ON wiki_pipeline_stage_checkpoints(lease_expires_at)
  WHERE lease_expires_at IS NOT NULL;
