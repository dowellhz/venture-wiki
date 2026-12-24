CREATE TABLE IF NOT EXISTS wiki_knowledge_gap_work_items (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'qa_evidence_gap',
  status TEXT NOT NULL DEFAULT 'open',
  severity TEXT NOT NULL DEFAULT 'medium',
  entry_id TEXT,
  question TEXT NOT NULL,
  intents JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  trigger_reason TEXT NOT NULL DEFAULT '',
  next_action TEXT NOT NULL DEFAULT 'research_evidence',
  occurrences INTEGER NOT NULL DEFAULT 1,
  automatic_attempts INTEGER NOT NULL DEFAULT 0,
  escalation_level TEXT NOT NULL DEFAULT 'none',
  first_seen_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL,
  next_action_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT wiki_knowledge_gap_work_items_status_check
    CHECK (status IN ('open', 'researching', 'evidence_pending', 'resolved', 'failed')),
  CONSTRAINT wiki_knowledge_gap_work_items_severity_check
    CHECK (severity IN ('low', 'medium', 'high', 'critical'))
);

CREATE INDEX IF NOT EXISTS wiki_knowledge_gap_work_items_queue_idx
  ON wiki_knowledge_gap_work_items(status, severity, next_action_at, last_seen_at DESC)
  WHERE status IN ('open', 'researching', 'evidence_pending');

CREATE INDEX IF NOT EXISTS wiki_knowledge_gap_work_items_entry_idx
  ON wiki_knowledge_gap_work_items(entry_id, last_seen_at DESC)
  WHERE entry_id IS NOT NULL;
