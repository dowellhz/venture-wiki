CREATE TABLE IF NOT EXISTS wiki_us_company_discovery_source_health (
  source_id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  run_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  fetched_count INTEGER NOT NULL DEFAULT 0,
  new_event_count INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  average_latency_ms INTEGER NOT NULL DEFAULT 0,
  last_run_at TIMESTAMPTZ,
  next_retry_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS wiki_us_company_discovery_source_health_retry_idx
  ON wiki_us_company_discovery_source_health(next_retry_at);
