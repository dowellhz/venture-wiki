CREATE TABLE IF NOT EXISTS wiki_web_page_corpus (
  canonical_url TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  content_text TEXT NOT NULL DEFAULT '',
  content_markdown TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  extraction_engine TEXT NOT NULL DEFAULT '',
  quality_verdict TEXT NOT NULL DEFAULT 'good'
    CHECK (quality_verdict IN ('good', 'suspicious', 'bad')),
  quality_score INTEGER NOT NULL DEFAULT 0,
  quality_signals JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_audit JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_at TEXT NOT NULL DEFAULT '',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  access_count BIGINT NOT NULL DEFAULT 0,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(content_text, '')), 'B')
  ) STORED
);

CREATE INDEX IF NOT EXISTS wiki_web_page_corpus_search_idx
  ON wiki_web_page_corpus USING GIN(search_vector);

CREATE INDEX IF NOT EXISTS wiki_web_page_corpus_fetched_idx
  ON wiki_web_page_corpus(fetched_at DESC);

CREATE INDEX IF NOT EXISTS wiki_web_page_corpus_expires_idx
  ON wiki_web_page_corpus(expires_at)
  WHERE expires_at IS NOT NULL;
