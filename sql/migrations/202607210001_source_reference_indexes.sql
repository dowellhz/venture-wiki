CREATE INDEX IF NOT EXISTS wiki_entries_source_ids_gin_idx
  ON wiki_entries USING GIN ((COALESCE(data->'sourceIds', '[]'::jsonb)));

CREATE INDEX IF NOT EXISTS wiki_drafts_source_ids_gin_idx
  ON wiki_drafts USING GIN ((COALESCE(data->'sourceIds', '[]'::jsonb)));
