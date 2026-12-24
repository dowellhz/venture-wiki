CREATE TABLE IF NOT EXISTS content_recommendation_generations (
  id TEXT PRIMARY KEY,
  recommendation_type TEXT NOT NULL,
  subject_ref_type TEXT NOT NULL,
  subject_ref_id TEXT NOT NULL,
  algorithm_version TEXT NOT NULL DEFAULT '',
  subject_revision TEXT NOT NULL DEFAULT '',
  corpus_version TEXT NOT NULL DEFAULT '',
  feedback_revision TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'current',
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  invalidated_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content_recommendation_results (
  id TEXT PRIMARY KEY,
  generation_id TEXT NOT NULL REFERENCES content_recommendation_generations(id) ON DELETE CASCADE,
  candidate_ref_type TEXT NOT NULL,
  candidate_ref_id TEXT NOT NULL,
  rank INTEGER NOT NULL,
  score DOUBLE PRECISION,
  display_percent INTEGER,
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (generation_id, candidate_ref_type, candidate_ref_id)
);

CREATE TABLE IF NOT EXISTS content_recommendation_tasks (
  id TEXT PRIMARY KEY,
  recommendation_type TEXT NOT NULL,
  subject_ref_type TEXT NOT NULL,
  subject_ref_id TEXT NOT NULL,
  requested_revision TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ,
  error TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (recommendation_type, subject_ref_type, subject_ref_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS content_recommendation_generations_current_idx
  ON content_recommendation_generations(recommendation_type, subject_ref_type, subject_ref_id)
  WHERE status = 'current';

CREATE INDEX IF NOT EXISTS content_recommendation_generations_subject_idx
  ON content_recommendation_generations(
    recommendation_type, subject_ref_type, subject_ref_id, generated_at DESC
  );

CREATE INDEX IF NOT EXISTS content_recommendation_results_generation_rank_idx
  ON content_recommendation_results(generation_id, rank);

CREATE INDEX IF NOT EXISTS content_recommendation_tasks_runnable_idx
  ON content_recommendation_tasks(status, next_attempt_at, updated_at);
