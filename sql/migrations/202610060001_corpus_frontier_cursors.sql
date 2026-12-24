CREATE TABLE IF NOT EXISTS wiki_corpus_frontier_cursors (
  cursor_key TEXT PRIMARY KEY,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT '1970-01-01T00:00:00.000Z',
  change_type TEXT NOT NULL DEFAULT '',
  change_id TEXT NOT NULL DEFAULT '',
  entry_id TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO wiki_corpus_frontier_cursors (
  cursor_key,
  changed_at,
  change_type,
  change_id,
  entry_id,
  updated_at
)
SELECT
  'corpusFrontierCursorV1',
  CASE
    WHEN pg_input_is_valid(COALESCE(value->>'changedAt', ''), 'timestamp with time zone')
      THEN (value->>'changedAt')::timestamptz
    ELSE '1970-01-01T00:00:00.000Z'::timestamptz
  END,
  COALESCE(value->>'changeType', ''),
  COALESCE(value->>'changeId', ''),
  COALESCE(value->>'entryId', ''),
  now()
FROM wiki_app_state
WHERE key = 'corpusFrontierCursorV1'
ON CONFLICT (cursor_key) DO NOTHING;
