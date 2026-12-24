CREATE TABLE IF NOT EXISTS wiki_entity_external_identifiers (
  identifier_id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES wiki_entity_identities(identity_id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('company', 'person')),
  identifier_type TEXT NOT NULL,
  identifier_key TEXT NOT NULL,
  identifier_value TEXT NOT NULL,
  scope_key TEXT NOT NULL DEFAULT '',
  confidence DOUBLE PRECISION,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (entity_type, identifier_type, identifier_key, scope_key)
);

CREATE INDEX IF NOT EXISTS wiki_entity_external_identifiers_identity_idx
  ON wiki_entity_external_identifiers (identity_id, status);

CREATE INDEX IF NOT EXISTS wiki_entity_external_identifiers_lookup_idx
  ON wiki_entity_external_identifiers (entity_type, identifier_type, identifier_key, scope_key)
  WHERE status = 'active';
