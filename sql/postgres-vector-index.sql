CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS wiki_documents (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  company_name TEXT,
  title TEXT,
  source_type TEXT,
  trust_priority TEXT,
  uri TEXT,
  archive_path TEXT,
  markdown_path TEXT,
  content_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES wiki_documents(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  company_name TEXT,
  chunk_index INTEGER NOT NULL,
  trust_priority TEXT,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  token_estimate INTEGER NOT NULL DEFAULT 0,
  embedding_model TEXT,
  embedding_dim INTEGER,
  embedding vector(1024),
  embedding_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS wiki_chunks_document_index_idx
  ON wiki_chunks(document_id, chunk_index);

CREATE INDEX IF NOT EXISTS wiki_documents_source_idx
  ON wiki_documents(source_id);

CREATE INDEX IF NOT EXISTS wiki_chunks_company_idx
  ON wiki_chunks(company_name);

CREATE INDEX IF NOT EXISTS wiki_chunks_source_idx
  ON wiki_chunks(source_id);

CREATE INDEX IF NOT EXISTS wiki_chunks_embedding_hnsw_idx
  ON wiki_chunks USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;
