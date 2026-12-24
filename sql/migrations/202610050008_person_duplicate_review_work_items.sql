CREATE TABLE IF NOT EXISTS wiki_person_duplicate_review_runs (
  run_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  candidate_pairs INTEGER NOT NULL DEFAULT 0 CHECK (candidate_pairs >= 0),
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  results JSONB NOT NULL DEFAULT '[]'::jsonb,
  auto_merged JSONB NOT NULL DEFAULT '[]'::jsonb,
  merge_failures JSONB NOT NULL DEFAULT '[]'::jsonb,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  finished_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS wiki_person_duplicate_review_runs_finished_idx
  ON wiki_person_duplicate_review_runs (finished_at DESC, run_id DESC);

CREATE TABLE IF NOT EXISTS wiki_person_duplicate_review_items (
  pair_key TEXT PRIMARY KEY,
  left_person JSONB NOT NULL,
  right_person JSONB NOT NULL,
  decision JSONB NOT NULL DEFAULT '{}'::jsonb,
  review_reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'resolved', 'superseded')),
  resolution_action TEXT NOT NULL DEFAULT ''
    CHECK (resolution_action IN ('', 'merge', 'keep_separate')),
  resolution JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_run_id TEXT NOT NULL REFERENCES wiki_person_duplicate_review_runs(run_id),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS wiki_person_duplicate_review_items_status_idx
  ON wiki_person_duplicate_review_items (status, updated_at DESC, pair_key);
