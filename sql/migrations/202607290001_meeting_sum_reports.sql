CREATE TABLE IF NOT EXISTS wiki_meeting_sum_reports (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'processing',
  document_sha256 TEXT NOT NULL DEFAULT '',
  latest_version INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wiki_meeting_sum_reports_company_idx
  ON wiki_meeting_sum_reports(company_name, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_meeting_sum_reports_request_idx
  ON wiki_meeting_sum_reports(request_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS wiki_meeting_sum_report_versions (
  report_id TEXT NOT NULL REFERENCES wiki_meeting_sum_reports(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  status TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  quality JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, version)
);

CREATE INDEX IF NOT EXISTS wiki_meeting_sum_report_versions_created_idx
  ON wiki_meeting_sum_report_versions(report_id, created_at DESC);
