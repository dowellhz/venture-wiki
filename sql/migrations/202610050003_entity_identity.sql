CREATE TABLE IF NOT EXISTS wiki_entity_identities (
  identity_id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('company', 'person')),
  canonical_key TEXT NOT NULL,
  scope_key TEXT NOT NULL DEFAULT 'global',
  canonical_resource_type TEXT NOT NULL,
  canonical_resource_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'under_review')),
  revision BIGINT NOT NULL DEFAULT 1,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (entity_type, canonical_key, scope_key)
);

CREATE INDEX IF NOT EXISTS wiki_entity_identities_resource_idx
  ON wiki_entity_identities(canonical_resource_type, canonical_resource_id);

CREATE TABLE IF NOT EXISTS wiki_entity_aliases (
  alias_id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES wiki_entity_identities(identity_id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('company', 'person')),
  alias_key TEXT NOT NULL,
  alias_text TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT '',
  confidence NUMERIC(5,4),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rejected', 'superseded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (identity_id, alias_key)
);

CREATE INDEX IF NOT EXISTS wiki_entity_aliases_lookup_idx
  ON wiki_entity_aliases(entity_type, alias_key, status);

CREATE TABLE IF NOT EXISTS wiki_entity_resolution_decisions (
  decision_id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_revision TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  decision_fingerprint TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('matched', 'create_new', 'manual_review', 'rejected')),
  identity_id TEXT REFERENCES wiki_entity_identities(identity_id) ON DELETE SET NULL,
  confidence NUMERIC(5,4),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL DEFAULT '',
  decided_by TEXT NOT NULL DEFAULT '',
  decided_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subject_type, subject_id, subject_revision, policy_version, decision_fingerprint)
);

CREATE INDEX IF NOT EXISTS wiki_entity_resolution_subject_idx
  ON wiki_entity_resolution_decisions(subject_type, subject_id, decided_at DESC);
