CREATE TABLE IF NOT EXISTS wiki_financing_report_schedule_manifests (
  schedule_key TEXT PRIMARY KEY,
  report_kind TEXT NOT NULL,
  variant TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  worker_id TEXT NOT NULL DEFAULT '',
  lease_token TEXT NOT NULL DEFAULT '',
  lease_expires_at TIMESTAMPTZ,
  checkpoint JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (report_kind IN ('weekly', 'monthly', 'semiannual')),
  CHECK (status IN ('running', 'completed', 'failed')),
  CHECK (attempt_count >= 0),
  CHECK (from_date <= to_date)
);

CREATE INDEX IF NOT EXISTS wiki_financing_report_schedule_manifests_status_idx
  ON wiki_financing_report_schedule_manifests(status, lease_expires_at, updated_at);

CREATE INDEX IF NOT EXISTS wiki_financing_report_schedule_manifests_window_idx
  ON wiki_financing_report_schedule_manifests(report_kind, variant, from_date, to_date, updated_at DESC);
