-- Keep search reads independent of raw materials, version history and audit traces.
CREATE FUNCTION wiki_search_projection(payload JSONB) RETURNS JSONB
LANGUAGE SQL IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
  FROM jsonb_each(payload)
  WHERE key = ANY(ARRAY[
    'id', 'title', 'type', 'status', 'summary', 'companyIntro', 'description',
    'businessOverview', 'searchDocument', 'aliases', 'companyAliases', 'tags',
    'sections', 'personProfile', 'sourceIds', 'website', 'updatedAt', 'createdAt',
    'nameEn', 'nameZh', 'companyName', 'oneLinerZh', 'oneLinerEn',
    'descriptionZh', 'descriptionEn'
  ]::text[])
$$;

CREATE TABLE wiki_search_documents (
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ,
  data JSONB NOT NULL,
  search_text TEXT GENERATED ALWAYS AS (data::text) STORED,
  PRIMARY KEY (resource_type, resource_id)
);

CREATE FUNCTION sync_wiki_search_document() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  kind TEXT := CASE WHEN TG_TABLE_NAME = 'wiki_entries' THEN 'entry' ELSE 'us_company' END;
  projection JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM wiki_search_documents WHERE resource_type = kind AND resource_id = OLD.id;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.id IS DISTINCT FROM NEW.id THEN
    DELETE FROM wiki_search_documents WHERE resource_type = kind AND resource_id = OLD.id;
  END IF;
  projection := wiki_search_projection(NEW.data) || jsonb_build_object(
    'id', NEW.id, 'title', NEW.title, 'status', NEW.status, 'updatedAt', NEW.updated_at
  );
  IF kind = 'entry' THEN
    projection := projection || jsonb_build_object('type', NEW.entry_type);
  ELSE
    projection := projection || jsonb_build_object('type', 'US公司', 'summary', NEW.summary, 'website', NEW.website);
  END IF;
  INSERT INTO wiki_search_documents(resource_type, resource_id, title, updated_at, data)
  VALUES(kind, NEW.id, NEW.title, NEW.updated_at, projection)
  ON CONFLICT(resource_type, resource_id) DO UPDATE SET
    title = EXCLUDED.title, updated_at = EXCLUDED.updated_at, data = EXCLUDED.data;
  RETURN NEW;
END
$$;

CREATE TRIGGER wiki_entries_search_document_sync
AFTER INSERT OR UPDATE OF id, data, title, entry_type, status, updated_at OR DELETE ON wiki_entries
FOR EACH ROW EXECUTE FUNCTION sync_wiki_search_document();

CREATE TRIGGER wiki_us_companies_search_document_sync
AFTER INSERT OR UPDATE OF id, data, title, summary, website, status, updated_at OR DELETE ON wiki_us_companies
FOR EACH ROW EXECUTE FUNCTION sync_wiki_search_document();

INSERT INTO wiki_search_documents(resource_type, resource_id, title, updated_at, data)
SELECT 'entry', id, title, updated_at,
  wiki_search_projection(data) || jsonb_build_object('id', id, 'title', title, 'type', entry_type, 'status', status, 'updatedAt', updated_at)
FROM wiki_entries;

INSERT INTO wiki_search_documents(resource_type, resource_id, title, updated_at, data)
SELECT 'us_company', id, title, updated_at,
  wiki_search_projection(data) || jsonb_build_object('id', id, 'title', title, 'type', 'US公司', 'status', status,
    'summary', summary, 'website', website, 'updatedAt', updated_at)
FROM wiki_us_companies;
