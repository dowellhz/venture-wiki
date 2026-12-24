CREATE TABLE IF NOT EXISTS wiki_entity_relationships (
  relationship_id TEXT PRIMARY KEY,
  subject_identity_id TEXT NOT NULL REFERENCES wiki_entity_identities(identity_id),
  predicate TEXT NOT NULL,
  object_identity_id TEXT NOT NULL REFERENCES wiki_entity_identities(identity_id),
  scope_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  revision INTEGER NOT NULL DEFAULT 1,
  source_revision TEXT NOT NULL DEFAULT '',
  command_fingerprint TEXT NOT NULL,
  confidence NUMERIC,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (subject_identity_id <> object_identity_id),
  CHECK (status IN ('active', 'revoked')),
  CHECK (revision > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS wiki_entity_relationships_active_fact_uniq
  ON wiki_entity_relationships (subject_identity_id, predicate, object_identity_id, scope_key)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS wiki_entity_relationships_subject_idx
  ON wiki_entity_relationships (subject_identity_id, status, predicate, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_entity_relationships_object_idx
  ON wiki_entity_relationships (object_identity_id, status, predicate, updated_at DESC);

CREATE TABLE IF NOT EXISTS wiki_entity_relationship_events (
  event_id TEXT PRIMARY KEY,
  relationship_id TEXT NOT NULL REFERENCES wiki_entity_relationships(relationship_id),
  revision INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (event_type IN ('created', 'updated', 'revoked')),
  UNIQUE (relationship_id, revision)
);

CREATE INDEX IF NOT EXISTS wiki_entity_relationship_events_history_idx
  ON wiki_entity_relationship_events (relationship_id, revision DESC);
