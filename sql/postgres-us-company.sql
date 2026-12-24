CREATE TABLE IF NOT EXISTS wiki_us_company_radar_candidates (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  confidence NUMERIC,
  source_url TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_us_company_radar_runs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_us_company_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_us_companies (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_us_company_sources (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES wiki_us_companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS wiki_us_company_versions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES wiki_us_companies(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL DEFAULT 0,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  diff JSONB,
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_investor_entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  normalized_name TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_us_company_funding_claims (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES wiki_us_companies(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL DEFAULT '',
  field_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  confidence NUMERIC,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_us_company_funding_events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES wiki_us_companies(id) ON DELETE CASCADE,
  event_date TEXT NOT NULL DEFAULT '',
  round TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_us_company_projections (
  company_id TEXT NOT NULL REFERENCES wiki_us_companies(id) ON DELETE CASCADE,
  projection_type TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  source_revision TEXT NOT NULL DEFAULT '',
  source_hash TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, projection_type)
);

CREATE INDEX IF NOT EXISTS wiki_us_company_radar_candidates_status_idx
  ON wiki_us_company_radar_candidates(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_us_company_radar_candidates_company_idx
  ON wiki_us_company_radar_candidates(company_name);

CREATE INDEX IF NOT EXISTS wiki_us_company_radar_runs_started_idx
  ON wiki_us_company_radar_runs(started_at DESC);

CREATE INDEX IF NOT EXISTS wiki_us_companies_status_idx
  ON wiki_us_companies(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_us_companies_title_idx
  ON wiki_us_companies(title);

CREATE INDEX IF NOT EXISTS wiki_us_company_sources_company_idx
  ON wiki_us_company_sources(company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS wiki_us_company_versions_company_idx
  ON wiki_us_company_versions(company_id, version_no DESC);

CREATE UNIQUE INDEX IF NOT EXISTS wiki_investor_entities_normalized_name_idx
  ON wiki_investor_entities(normalized_name) WHERE normalized_name <> '';

CREATE INDEX IF NOT EXISTS wiki_us_company_funding_claims_company_idx
  ON wiki_us_company_funding_claims(company_id, event_key, field_key);

CREATE INDEX IF NOT EXISTS wiki_us_company_funding_events_company_idx
  ON wiki_us_company_funding_events(company_id, event_date, round);

CREATE INDEX IF NOT EXISTS wiki_us_company_projections_revision_idx
  ON wiki_us_company_projections(company_id, projection_type, source_revision);
