WITH legacy AS (
  SELECT value AS radar
  FROM wiki_app_state
  WHERE key = 'usCompanyRadar'
    AND jsonb_typeof(value) = 'object'
)
INSERT INTO wiki_us_company_config (key, value, updated_at)
SELECT 'radar', radar - 'candidates' - 'runs', now()
FROM legacy
ON CONFLICT (key) DO NOTHING;

WITH legacy AS (
  SELECT value AS radar
  FROM wiki_app_state
  WHERE key = 'usCompanyRadar'
    AND jsonb_typeof(value) = 'object'
)
INSERT INTO wiki_us_company_radar_candidates (
  id, company_name, status, confidence, source_url, updated_at, sort_order, revision, data
)
SELECT
  COALESCE(NULLIF(item->>'id', ''), md5(item::text || ':' || ordinal::text)),
  COALESCE(NULLIF(item->>'nameEn', ''), item->>'companyName', ''),
  COALESCE(item->>'status', ''),
  CASE WHEN COALESCE(item->>'confidence', '') ~ '^-?[0-9]+(?:\.[0-9]+)?$'
    THEN (item->>'confidence')::numeric ELSE NULL END,
  COALESCE(item->>'sourceUrl', ''),
  CASE
    WHEN COALESCE(NULLIF(item->>'updatedAt', ''), NULLIF(item->>'discoveredAt', ''), item->>'firstSeenAt', '')
      ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN COALESCE(NULLIF(item->>'updatedAt', ''), NULLIF(item->>'discoveredAt', ''), item->>'firstSeenAt')::timestamptz
    ELSE NULL
  END,
  ordinal - 1,
  CASE WHEN COALESCE(item->>'workflowRevision', '') ~ '^[0-9]+$'
    THEN (item->>'workflowRevision')::bigint ELSE 0 END,
  item
FROM legacy
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(radar->'candidates') = 'array' THEN radar->'candidates' ELSE '[]'::jsonb END
) WITH ORDINALITY AS source(item, ordinal)
WHERE jsonb_typeof(item) = 'object'
ON CONFLICT (id) DO NOTHING;

WITH legacy AS (
  SELECT value AS radar
  FROM wiki_app_state
  WHERE key = 'usCompanyRadar'
    AND jsonb_typeof(value) = 'object'
)
INSERT INTO wiki_us_company_radar_runs (
  id, status, started_at, finished_at, sort_order, data
)
SELECT
  COALESCE(NULLIF(item->>'id', ''), NULLIF(item->>'runId', ''), md5(item::text || ':' || ordinal::text)),
  COALESCE(item->>'status', ''),
  CASE WHEN COALESCE(item->>'startedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (item->>'startedAt')::timestamptz ELSE NULL END,
  CASE WHEN COALESCE(item->>'finishedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (item->>'finishedAt')::timestamptz ELSE NULL END,
  ordinal - 1,
  item
FROM legacy
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(radar->'runs') = 'array' THEN radar->'runs' ELSE '[]'::jsonb END
) WITH ORDINALITY AS source(item, ordinal)
WHERE jsonb_typeof(item) = 'object'
ON CONFLICT (id) DO NOTHING;
