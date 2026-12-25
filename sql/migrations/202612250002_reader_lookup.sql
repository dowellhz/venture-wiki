-- Bound the index key even for imported documents with long titles.
CREATE INDEX IF NOT EXISTS wiki_search_documents_exact_title_idx
  ON wiki_search_documents (left(lower(title), 160));

-- The reader never shows archived drafts. Keep NULL and legacy statuses eligible.
CREATE INDEX IF NOT EXISTS wiki_drafts_reader_created_idx
  ON wiki_drafts (created_at, id)
  WHERE (data->>'lifecycleStatus') IS DISTINCT FROM '已归档';

-- Without expression statistics the planner estimates almost every row is active.
CREATE STATISTICS IF NOT EXISTS wiki_drafts_lifecycle_stats
  ON ((data->>'lifecycleStatus')) FROM wiki_drafts;
ANALYZE wiki_drafts;
ANALYZE wiki_search_documents;
