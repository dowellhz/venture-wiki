-- Keep deletion intent independently of mutable entries and candidate links so
-- late automatic publication cannot recreate the same company under a new id.
CREATE TABLE IF NOT EXISTS wiki_entry_delete_tombstones (
  entry_id TEXT PRIMARY KEY,
  entry_type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  entry_identity JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS wiki_entry_delete_tombstones_company_idx
  ON wiki_entry_delete_tombstones(entry_type, title, entry_id)
  WHERE entry_type = '公司';

-- Preserve the old id-only safety marker. Historical rows do not claim an
-- entity match that cannot be proved from the retained legacy value.
INSERT INTO wiki_entry_delete_tombstones(entry_id, entry_identity)
SELECT item.key, jsonb_build_object(
  'id', item.key,
  'legacyDeletedAt', CASE WHEN jsonb_typeof(item.value) = 'string' THEN item.value #>> '{}' ELSE '' END
)
FROM wiki_app_state state
CROSS JOIN LATERAL jsonb_each(
  CASE WHEN jsonb_typeof(state.value) = 'object' THEN state.value ELSE '{}'::jsonb END
) item
WHERE state.key = 'entryDeleteTombstones'
ON CONFLICT (entry_id) DO NOTHING;
