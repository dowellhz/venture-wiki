CREATE TABLE IF NOT EXISTS wiki_lint_state (
  state_key TEXT PRIMARY KEY,
  lint_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  lint_health JSONB NOT NULL DEFAULT '{}'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(lint_config) = 'object'),
  CHECK (jsonb_typeof(lint_health) = 'object')
);

WITH legacy AS (
  SELECT
    COALESCE((SELECT value FROM wiki_app_state WHERE key = 'lintConfig'), '{}'::jsonb) AS lint_config,
    COALESCE((SELECT value FROM wiki_app_state WHERE key = 'lintHealth'), '{}'::jsonb) AS lint_health
)
INSERT INTO wiki_lint_state (state_key, lint_config, lint_health, revision, updated_at)
SELECT
  'default',
  CASE WHEN jsonb_typeof(lint_config) = 'object' THEN lint_config ELSE '{}'::jsonb END,
  CASE WHEN jsonb_typeof(lint_health) = 'object' THEN lint_health ELSE '{}'::jsonb END,
  1,
  now()
FROM legacy
ON CONFLICT (state_key) DO NOTHING;

WITH legacy AS (
  SELECT COALESCE((SELECT value FROM wiki_app_state WHERE key = 'lintFindings'), '[]'::jsonb) AS items
)
INSERT INTO wiki_lint_findings (
  id, status, severity, category, target_type, target_id, fingerprint, updated_at, data
)
SELECT
  COALESCE(NULLIF(item->>'id', ''), md5(item::text || ':' || ordinal::text)),
  COALESCE(item->>'status', ''),
  COALESCE(item->>'severity', ''),
  COALESCE(item->>'category', ''),
  COALESCE(item->>'targetType', ''),
  COALESCE(item->>'targetId', ''),
  COALESCE(item->>'fingerprint', ''),
  CASE WHEN COALESCE(NULLIF(item->>'updatedAt', ''), item->>'createdAt', '')
    ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN COALESCE(NULLIF(item->>'updatedAt', ''), item->>'createdAt')::timestamptz ELSE now() END,
  item
FROM legacy
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(items) = 'array' THEN items ELSE '[]'::jsonb END
) WITH ORDINALITY AS source(item, ordinal)
WHERE jsonb_typeof(item) = 'object'
ON CONFLICT (id) DO NOTHING;

WITH legacy AS (
  SELECT COALESCE((SELECT value FROM wiki_app_state WHERE key = 'lintExecutions'), '[]'::jsonb) AS items
)
INSERT INTO wiki_lint_executions (
  id, status, category, target_id, started_at, finished_at, data
)
SELECT
  COALESCE(NULLIF(item->>'id', ''), md5(item::text || ':' || ordinal::text)),
  COALESCE(item->>'status', ''),
  COALESCE(item->>'category', ''),
  COALESCE(item->>'targetId', ''),
  CASE WHEN COALESCE(item->>'startedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (item->>'startedAt')::timestamptz ELSE NULL END,
  CASE WHEN COALESCE(item->>'finishedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (item->>'finishedAt')::timestamptz ELSE NULL END,
  item
FROM legacy
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(items) = 'array' THEN items ELSE '[]'::jsonb END
) WITH ORDINALITY AS source(item, ordinal)
WHERE jsonb_typeof(item) = 'object'
ON CONFLICT (id) DO NOTHING;

WITH legacy AS (
  SELECT COALESCE((SELECT value FROM wiki_app_state WHERE key = 'lintRuns'), '[]'::jsonb) AS items
)
INSERT INTO wiki_lint_runs (id, status, started_at, finished_at, data)
SELECT
  COALESCE(NULLIF(item->>'id', ''), md5(item::text || ':' || ordinal::text)),
  COALESCE(item->>'status', ''),
  CASE WHEN COALESCE(item->>'startedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (item->>'startedAt')::timestamptz ELSE NULL END,
  CASE WHEN COALESCE(item->>'finishedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (item->>'finishedAt')::timestamptz ELSE NULL END,
  item
FROM legacy
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(items) = 'array' THEN items ELSE '[]'::jsonb END
) WITH ORDINALITY AS source(item, ordinal)
WHERE jsonb_typeof(item) = 'object'
ON CONFLICT (id) DO NOTHING;
