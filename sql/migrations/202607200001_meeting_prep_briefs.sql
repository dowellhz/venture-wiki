CREATE TABLE IF NOT EXISTS wiki_meeting_prep_briefs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  meeting_at TIMESTAMPTZ NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'intro',
  status TEXT NOT NULL DEFAULT 'draft',
  latest_version INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wiki_meeting_prep_briefs_company_idx
  ON wiki_meeting_prep_briefs(company_id, meeting_at DESC);

CREATE TABLE IF NOT EXISTS wiki_meeting_prep_brief_versions (
  brief_id TEXT NOT NULL REFERENCES wiki_meeting_prep_briefs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  quality JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (brief_id, version)
);

CREATE INDEX IF NOT EXISTS wiki_meeting_prep_brief_versions_created_idx
  ON wiki_meeting_prep_brief_versions(brief_id, created_at DESC);
