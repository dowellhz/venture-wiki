CREATE TABLE IF NOT EXISTS wiki_us_company_entity_candidates (
  id TEXT PRIMARY KEY,
  entity_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unresolved',
  canonical_name TEXT NOT NULL DEFAULT '',
  website_domain TEXT NOT NULL DEFAULT '',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS wiki_us_company_entity_candidates_key_idx
  ON wiki_us_company_entity_candidates(entity_key) WHERE entity_key <> '';

CREATE INDEX IF NOT EXISTS wiki_us_company_entity_candidates_status_seen_idx
  ON wiki_us_company_entity_candidates(status, last_seen_at DESC);
