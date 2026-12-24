-- Legal document QA module schema.
-- This file is the Postgres contract for moving the current local JSON store
-- under data/legal-documents into managed persistence.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS legal_collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE legal_collections
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private';

UPDATE legal_collections
SET visibility = 'private'
WHERE visibility NOT IN ('private', 'shared');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'legal_collections_visibility_check'
  ) THEN
    ALTER TABLE legal_collections
      ADD CONSTRAINT legal_collections_visibility_check CHECK (visibility IN ('private', 'shared'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS legal_files (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  jurisdiction TEXT NOT NULL DEFAULT 'cn' CHECK (jurisdiction IN ('cn', 'us')),
  size_bytes BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploaded',
  indexing_status TEXT NOT NULL DEFAULT 'pending',
  locator_mode TEXT NOT NULL DEFAULT 'pending',
  original_path TEXT NOT NULL DEFAULT '',
  extracted_path TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legal_files_collection_idx
  ON legal_files(collection_id, created_at DESC);

CREATE TABLE IF NOT EXISTS legal_documents (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES legal_files(id) ON DELETE CASCADE,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  parser_engine TEXT NOT NULL DEFAULT '',
  text_hash TEXT NOT NULL DEFAULT '',
  extracted_text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legal_documents_file_idx
  ON legal_documents(file_id);

CREATE TABLE IF NOT EXISTS legal_chunks (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES legal_files(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES legal_documents(id) ON DELETE CASCADE,
  jurisdiction TEXT NOT NULL DEFAULT 'cn' CHECK (jurisdiction IN ('cn', 'us')),
  chunk_index INTEGER NOT NULL DEFAULT 0,
  section_path JSONB NOT NULL DEFAULT '[]'::jsonb,
  section_title TEXT NOT NULL DEFAULT '',
  section_number TEXT NOT NULL DEFAULT '',
  heading TEXT NOT NULL DEFAULT '',
  page_number INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '',
  locator JSONB NOT NULL DEFAULT '{}'::jsonb,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(section_number, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(section_title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(heading, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(text, '')), 'C')
  ) STORED,
  embedding_dim INTEGER NOT NULL DEFAULT 0,
  embedding vector(1024),
  embedding_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE legal_chunks
  ADD COLUMN IF NOT EXISTS section_path JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS section_title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS section_number TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS heading TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS page_number INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(section_number, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(section_title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(heading, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(text, '')), 'C')
  ) STORED,
  ADD COLUMN IF NOT EXISTS embedding_dim INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS embedding_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS legal_chunks_collection_idx
  ON legal_chunks(collection_id, jurisdiction, file_id, chunk_index);

CREATE INDEX IF NOT EXISTS legal_chunks_search_idx
  ON legal_chunks USING GIN(search_vector);

CREATE INDEX IF NOT EXISTS legal_chunks_embedding_hnsw_idx
  ON legal_chunks USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE TABLE IF NOT EXISTS legal_qa_sessions (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Legal QA',
  owner TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legal_qa_sessions_collection_idx
  ON legal_qa_sessions(collection_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS legal_qa_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES legal_qa_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  answer TEXT NOT NULL DEFAULT '',
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  retrieval_trace JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legal_qa_messages_session_idx
  ON legal_qa_messages(session_id, created_at ASC);
