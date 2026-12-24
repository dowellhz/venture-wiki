CREATE INDEX IF NOT EXISTS wiki_pipeline_checkpoints_owner_updated_idx
  ON wiki_pipeline_stage_checkpoints(namespace, owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS wiki_crawler_domain_health (
  hostname TEXT PRIMARY KEY,
  attempts BIGINT NOT NULL DEFAULT 0,
  usable_pages BIGINT NOT NULL DEFAULT 0,
  rejected_pages BIGINT NOT NULL DEFAULT 0,
  elapsed_ms BIGINT NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_http_status INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  cooldown_until TIMESTAMPTZ,
  lease_id TEXT NOT NULL DEFAULT '',
  lease_expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
