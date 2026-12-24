CREATE TABLE IF NOT EXISTS wiki_entity_identity_redirects (
  redirect_id TEXT PRIMARY KEY,
  source_identity_id TEXT NOT NULL REFERENCES wiki_entity_identities(identity_id),
  target_identity_id TEXT NOT NULL REFERENCES wiki_entity_identities(identity_id),
  reason TEXT NOT NULL DEFAULT '',
  decision_id TEXT,
  actor TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (source_identity_id <> target_identity_id),
  UNIQUE (source_identity_id)
);

CREATE INDEX IF NOT EXISTS wiki_entity_identity_redirects_target_idx
  ON wiki_entity_identity_redirects (target_identity_id, created_at DESC);

WITH ranked AS (
  SELECT identity_id,
         first_value(identity_id) OVER (
           PARTITION BY entity_type, canonical_resource_type, canonical_resource_id
           ORDER BY updated_at DESC, identity_id
         ) AS target_identity_id,
         row_number() OVER (
           PARTITION BY entity_type, canonical_resource_type, canonical_resource_id
           ORDER BY updated_at DESC, identity_id
         ) AS position
  FROM wiki_entity_identities
  WHERE status = 'active'
)
INSERT INTO wiki_entity_identity_redirects (
  redirect_id, source_identity_id, target_identity_id, reason, actor
)
SELECT 'identity-redirect-migration-' || md5(identity_id || ':' || target_identity_id),
       identity_id,
       target_identity_id,
       'superseded identity generated before resource-stable identity ids',
       'schema-migration'
FROM ranked
WHERE position > 1
ON CONFLICT (source_identity_id) DO NOTHING;

WITH ranked AS (
  SELECT identity_id,
         first_value(identity_id) OVER (
           PARTITION BY entity_type, canonical_resource_type, canonical_resource_id
           ORDER BY updated_at DESC, identity_id
         ) AS target_identity_id,
         row_number() OVER (
           PARTITION BY entity_type, canonical_resource_type, canonical_resource_id
           ORDER BY updated_at DESC, identity_id
         ) AS position
  FROM wiki_entity_identities
  WHERE status = 'active'
)
UPDATE wiki_entity_identities identity
SET status = 'merged',
    revision = identity.revision + 1,
    data = identity.data || jsonb_build_object(
      'redirectIdentityId', ranked.target_identity_id,
      'migrationReason', 'resource-stable identity id convergence'
    ),
    updated_at = now()
FROM ranked
WHERE identity.identity_id = ranked.identity_id
  AND ranked.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS wiki_entity_identities_active_resource_uniq
  ON wiki_entity_identities (entity_type, canonical_resource_type, canonical_resource_id)
  WHERE status = 'active';
