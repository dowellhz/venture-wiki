CREATE TABLE IF NOT EXISTS wiki_entry_presentations (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL,
  content_revision TEXT NOT NULL,
  design_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  job_id TEXT NOT NULL DEFAULT '',
  planning_mode TEXT NOT NULL DEFAULT '',
  renderer TEXT NOT NULL DEFAULT '',
  plan_path TEXT NOT NULL DEFAULT '',
  pptx_path TEXT NOT NULL DEFAULT '',
  file_sha256 TEXT NOT NULL DEFAULT '',
  slide_count INTEGER NOT NULL DEFAULT 0,
  byte_size BIGINT NOT NULL DEFAULT 0,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ready_at TIMESTAMPTZ,
  stale_at TIMESTAMPTZ,
  UNIQUE (entry_id, content_revision, design_version),
  CHECK (status IN ('queued', 'running', 'ready', 'failed', 'stale')),
  CHECK (slide_count >= 0),
  CHECK (byte_size >= 0)
);

CREATE INDEX IF NOT EXISTS wiki_entry_presentations_entry_current_idx
  ON wiki_entry_presentations(entry_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_entry_presentations_status_idx
  ON wiki_entry_presentations(status, updated_at);
