CREATE TABLE IF NOT EXISTS wiki_us_company_discovery_query_ledger (
  query_key TEXT PRIMARY KEY,
  family TEXT NOT NULL DEFAULT '',
  query_text TEXT NOT NULL DEFAULT '',
  run_count INTEGER NOT NULL DEFAULT 0,
  result_count INTEGER NOT NULL DEFAULT 0,
  new_event_count INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_run_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS wiki_us_company_discovery_query_ledger_family_run_idx
  ON wiki_us_company_discovery_query_ledger(family, last_run_at);
