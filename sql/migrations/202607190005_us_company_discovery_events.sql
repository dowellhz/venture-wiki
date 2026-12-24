CREATE TABLE IF NOT EXISTS wiki_us_company_discovery_events (
  id TEXT PRIMARY KEY,
  event_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'discovered',
  company_name TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  normalized_url TEXT NOT NULL DEFAULT '',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS wiki_us_company_discovery_events_key_idx
  ON wiki_us_company_discovery_events(event_key) WHERE event_key <> '';

CREATE INDEX IF NOT EXISTS wiki_us_company_discovery_events_status_seen_idx
  ON wiki_us_company_discovery_events(status, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS wiki_us_company_discovery_events_url_idx
  ON wiki_us_company_discovery_events(normalized_url) WHERE normalized_url <> '';
