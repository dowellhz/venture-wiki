CREATE TABLE IF NOT EXISTS industry_prospectuses (
  id TEXT PRIMARY KEY,
  company_entry_id TEXT NOT NULL DEFAULT '',
  final_entry_id TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  market TEXT NOT NULL DEFAULT 'HK',
  document_version TEXT NOT NULL DEFAULT '',
  filing_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  failure_reason TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS industry_prospectus_sources (
  id TEXT PRIMARY KEY,
  prospectus_id TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT '',
  original_url TEXT NOT NULL DEFAULT '',
  resolved_url TEXT NOT NULL DEFAULT '',
  pdf_ref TEXT NOT NULL DEFAULT '',
  parsed_text_ref TEXT NOT NULL DEFAULT '',
  file_bytes INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 0,
  extraction_quality JSONB NOT NULL DEFAULT '{}'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS industry_prospectuses_company_idx
  ON industry_prospectuses(company_entry_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS industry_prospectuses_status_idx
  ON industry_prospectuses(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS industry_prospectus_sources_parent_idx
  ON industry_prospectus_sources(prospectus_id, created_at);

CREATE INDEX IF NOT EXISTS industry_prospectus_sources_url_idx
  ON industry_prospectus_sources(original_url, resolved_url)
  WHERE pdf_ref <> '';
