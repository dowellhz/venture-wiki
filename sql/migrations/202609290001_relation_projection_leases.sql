ALTER TABLE content_relation_projection_tasks
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS execution_deadline TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS content_relation_projection_tasks_expired_idx
  ON content_relation_projection_tasks(lease_expires_at, id)
  WHERE status = 'running' AND lease_expires_at IS NOT NULL;
