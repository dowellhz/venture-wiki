ALTER TABLE wiki_late_task_artifacts
  ADD COLUMN retired_at TIMESTAMPTZ;

CREATE INDEX wiki_late_task_artifacts_active_task_idx
  ON wiki_late_task_artifacts(task_id, created_at, request_key)
  WHERE retired_at IS NULL;
