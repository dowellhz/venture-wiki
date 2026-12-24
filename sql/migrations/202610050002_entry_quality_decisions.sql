CREATE TABLE IF NOT EXISTS wiki_entry_quality_decisions (
  decision_id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('draft', 'entry')),
  subject_id TEXT NOT NULL,
  content_revision TEXT NOT NULL,
  entry_revision BIGINT,
  draft_id TEXT NOT NULL DEFAULT '',
  policy_profile TEXT NOT NULL DEFAULT 'default',
  policy_version TEXT NOT NULL,
  decision_fingerprint TEXT NOT NULL,
  outcome TEXT NOT NULL
    CHECK (outcome IN ('allowed', 'bypassed', 'blocked', 'manual_review_required')),
  gate_decision TEXT NOT NULL DEFAULT '',
  quality_status TEXT NOT NULL DEFAULT '',
  quality_score NUMERIC(6, 2),
  findings JSONB NOT NULL DEFAULT '[]'::jsonb,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  decided_by TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subject_type, subject_id, content_revision, policy_version, decision_fingerprint)
);

CREATE INDEX IF NOT EXISTS wiki_entry_quality_decisions_subject_idx
  ON wiki_entry_quality_decisions(subject_type, subject_id, decided_at DESC);

CREATE INDEX IF NOT EXISTS wiki_entry_quality_decisions_blocked_idx
  ON wiki_entry_quality_decisions(outcome, decided_at DESC)
  WHERE outcome IN ('blocked', 'manual_review_required');
