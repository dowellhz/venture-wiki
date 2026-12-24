CREATE TABLE IF NOT EXISTS wiki_pipeline_stage_checkpoints (
  task_id TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  owner_type TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  input_revision TEXT NOT NULL DEFAULT '',
  design_version TEXT NOT NULL DEFAULT '',
  prompt_version TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wiki_pipeline_stage_checkpoints_owner_idx
  ON wiki_pipeline_stage_checkpoints(owner_type, owner_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_pipeline_stage_checkpoints_expiry_idx
  ON wiki_pipeline_stage_checkpoints(expires_at)
  WHERE expires_at IS NOT NULL;
