-- Scope counters are transactional tombstones: never delete/reset them during retention.
-- Statement triggers deduplicate scopes for bulk writes; pre-migration data starts at revision zero.
CREATE TABLE wiki_vector_index_revisions (
  scope JSONB PRIMARY KEY,
  revision BIGINT NOT NULL CHECK (revision > 0)
);

CREATE FUNCTION wiki_advance_vector_index_revisions() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  changed_rows TEXT;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    INSERT INTO wiki_vector_index_revisions (scope, revision) VALUES ('["epoch"]', 1)
    ON CONFLICT (scope) DO UPDATE
      SET revision = wiki_vector_index_revisions.revision + 1;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    changed_rows := 'SELECT company_name, source_id FROM new_chunks';
  ELSIF TG_OP = 'DELETE' THEN
    changed_rows := 'SELECT company_name, source_id FROM old_chunks';
  ELSE
    changed_rows := 'SELECT company_name, source_id FROM old_chunks UNION SELECT company_name, source_id FROM new_chunks';
  END IF;
  EXECUTE '
    INSERT INTO wiki_vector_index_revisions (scope, revision)
    SELECT DISTINCT scopes.scope, 1
    FROM (' || changed_rows || ') changed
    CROSS JOIN LATERAL (VALUES
      (jsonb_build_array(''global'')),
      (jsonb_build_array(''company'', changed.company_name)),
      (jsonb_build_array(''source'', changed.source_id)),
      (jsonb_build_array(''company-source'', changed.company_name, changed.source_id))
    ) scopes(scope)
    ORDER BY scopes.scope
    ON CONFLICT (scope) DO UPDATE
      SET revision = wiki_vector_index_revisions.revision + 1';
  RETURN NULL;
END;
$$;

CREATE TRIGGER wiki_chunks_revision_insert AFTER INSERT ON wiki_chunks
REFERENCING NEW TABLE AS new_chunks
FOR EACH STATEMENT EXECUTE FUNCTION wiki_advance_vector_index_revisions();
CREATE TRIGGER wiki_chunks_revision_update AFTER UPDATE ON wiki_chunks
REFERENCING OLD TABLE AS old_chunks NEW TABLE AS new_chunks
FOR EACH STATEMENT EXECUTE FUNCTION wiki_advance_vector_index_revisions();
CREATE TRIGGER wiki_chunks_revision_delete AFTER DELETE ON wiki_chunks
REFERENCING OLD TABLE AS old_chunks
FOR EACH STATEMENT EXECUTE FUNCTION wiki_advance_vector_index_revisions();
CREATE TRIGGER wiki_chunks_revision_truncate AFTER TRUNCATE ON wiki_chunks
FOR EACH STATEMENT EXECUTE FUNCTION wiki_advance_vector_index_revisions();
