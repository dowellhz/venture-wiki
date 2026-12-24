CREATE INDEX IF NOT EXISTS wiki_batch_ingest_items_updated_batch_idx
  ON wiki_batch_ingest_items(updated_at DESC, batch_id);
