ALTER TABLE wiki_web_page_corpus
  ADD COLUMN IF NOT EXISTS frontier_status TEXT NOT NULL DEFAULT 'fetched',
  ADD COLUMN IF NOT EXISTS candidate_priority INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS origin_task TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS origin_query TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS origin_intent TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS search_rank INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS lease_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE wiki_web_page_corpus
  DROP CONSTRAINT IF EXISTS wiki_web_page_corpus_frontier_status_check;

ALTER TABLE wiki_web_page_corpus
  ADD CONSTRAINT wiki_web_page_corpus_frontier_status_check
  CHECK (frontier_status IN ('pending', 'leased', 'retryable', 'fetched', 'exhausted'));

UPDATE wiki_web_page_corpus
SET frontier_status = 'fetched', updated_at = GREATEST(updated_at, fetched_at)
WHERE content_text <> '' OR content_markdown <> '';

CREATE INDEX IF NOT EXISTS wiki_web_page_corpus_frontier_queue_idx
  ON wiki_web_page_corpus(frontier_status, next_retry_at, candidate_priority DESC, discovered_at)
  WHERE frontier_status IN ('pending', 'retryable');

CREATE INDEX IF NOT EXISTS wiki_web_page_corpus_frontier_lease_idx
  ON wiki_web_page_corpus(lease_expires_at)
  WHERE frontier_status = 'leased';
