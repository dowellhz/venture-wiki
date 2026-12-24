CREATE TABLE IF NOT EXISTS wiki_financing_topic_assessments (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  company_id TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL,
  decision TEXT NOT NULL DEFAULT 'uncertain',
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
  primary_vertical TEXT NOT NULL DEFAULT '',
  layer TEXT NOT NULL DEFAULT '',
  sub_sector TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'unresolved',
  reason TEXT NOT NULL DEFAULT '',
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_revision TEXT NOT NULL,
  taxonomy_version TEXT NOT NULL,
  classifier_version TEXT NOT NULL,
  requires_manual_review BOOLEAN NOT NULL DEFAULT false,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, topic, source_revision, taxonomy_version, classifier_version),
  CHECK (topic IN ('ai', 'healthcare')),
  CHECK (decision IN ('included', 'excluded', 'uncertain')),
  CHECK (confidence >= 0 AND confidence <= 1)
);

CREATE INDEX IF NOT EXISTS wiki_financing_topic_assessments_current_idx
  ON wiki_financing_topic_assessments(event_id, topic, assessed_at DESC);

CREATE INDEX IF NOT EXISTS wiki_financing_topic_assessments_retry_idx
  ON wiki_financing_topic_assessments(topic, assessed_at)
  WHERE decision = 'uncertain';

CREATE TABLE IF NOT EXISTS wiki_financing_report_manifests (
  id TEXT PRIMARY KEY,
  revision TEXT NOT NULL UNIQUE,
  report_kind TEXT NOT NULL,
  topic TEXT NOT NULL,
  from_date DATE,
  to_date DATE,
  input_count INTEGER NOT NULL DEFAULT 0,
  selected_count INTEGER NOT NULL DEFAULT 0,
  uncertain_count INTEGER NOT NULL DEFAULT 0,
  event_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  assessments JSONB NOT NULL DEFAULT '[]'::jsonb,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (report_kind IN ('weekly', 'monthly')),
  CHECK (topic IN ('ai', 'healthcare')),
  CHECK (input_count >= 0),
  CHECK (selected_count >= 0),
  CHECK (uncertain_count >= 0)
);

CREATE INDEX IF NOT EXISTS wiki_financing_report_manifests_window_idx
  ON wiki_financing_report_manifests(report_kind, topic, from_date, to_date, generated_at DESC);
