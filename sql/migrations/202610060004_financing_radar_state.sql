CREATE TABLE IF NOT EXISTS wiki_financing_radar_state (
  state_key TEXT PRIMARY KEY,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(data) = 'object')
);

WITH legacy AS (
  SELECT COALESCE(
    (SELECT value FROM wiki_app_state WHERE key = 'financingRadar'),
    '{}'::jsonb
  ) AS radar
)
INSERT INTO wiki_financing_radar_state (state_key, data, updated_at)
SELECT
  'default',
  CASE WHEN jsonb_typeof(radar) = 'object'
    THEN radar - 'candidates' - 'runs'
    ELSE '{}'::jsonb
  END,
  now()
FROM legacy
ON CONFLICT (state_key) DO NOTHING;

WITH legacy AS (
  SELECT
    COALESCE((SELECT value FROM wiki_app_state WHERE key = 'financingRadar'), '{}'::jsonb) AS radar,
    COALESCE((SELECT value FROM wiki_app_state WHERE key = 'financingRadarCandidates'), '[]'::jsonb) AS candidates
), source AS (
  SELECT CASE
    WHEN jsonb_typeof(candidates) = 'array' AND jsonb_array_length(candidates) > 0 THEN candidates
    WHEN jsonb_typeof(radar->'candidates') = 'array' THEN radar->'candidates'
    ELSE '[]'::jsonb
  END AS candidates
  FROM legacy
)
INSERT INTO wiki_financing_radar_candidates (
  candidate_key, company_name, status, auto_ingest_status, financing_date, source_url,
  workflow_stage, workflow_outcome, blocking_code, next_action, next_action_at,
  updated_at, sort_order, data
)
SELECT
  COALESCE(
    NULLIF(candidate->>'identityKey', ''),
    NULLIF(candidate #>> '{source,url}', ''),
    NULLIF(candidate->>'sourceUrl', ''),
    NULLIF(candidate->>'id', ''),
    md5(candidate::text)
  ),
  COALESCE(NULLIF(candidate->>'companyName', ''), candidate->>'entryTitle', ''),
  COALESCE(candidate->>'status', ''),
  COALESCE(candidate->>'autoIngestStatus', ''),
  COALESCE(NULLIF(candidate->>'financingDate', ''), candidate #>> '{financing,date}', ''),
  COALESCE(NULLIF(candidate->>'sourceUrl', ''), candidate #>> '{source,url}', ''),
  COALESCE(NULLIF(candidate #>> '{workflow,stage}', ''), 'discovered'),
  COALESCE(NULLIF(candidate #>> '{workflow,outcome}', ''), 'pending'),
  COALESCE(candidate #>> '{workflow,blockingCode}', ''),
  COALESCE(candidate #>> '{workflow,nextAction}', ''),
  CASE WHEN COALESCE(candidate #>> '{workflow,nextActionAt}', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (candidate #>> '{workflow,nextActionAt}')::timestamptz ELSE NULL END,
  CASE
    WHEN COALESCE(candidate #>> '{workflow,updatedAt}', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN (candidate #>> '{workflow,updatedAt}')::timestamptz
    WHEN COALESCE(candidate->>'updatedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN (candidate->>'updatedAt')::timestamptz
    ELSE now()
  END,
  ordinal - 1,
  candidate
FROM source
CROSS JOIN LATERAL jsonb_array_elements(candidates) WITH ORDINALITY AS item(candidate, ordinal)
WHERE jsonb_typeof(candidate) = 'object'
ON CONFLICT (candidate_key) DO NOTHING;

WITH legacy AS (
  SELECT
    COALESCE((SELECT value FROM wiki_app_state WHERE key = 'financingRadar'), '{}'::jsonb) AS radar,
    COALESCE((SELECT value FROM wiki_app_state WHERE key = 'financingRadarRuns'), '[]'::jsonb) AS runs
), source AS (
  SELECT CASE
    WHEN jsonb_typeof(runs) = 'array' AND jsonb_array_length(runs) > 0 THEN runs
    WHEN jsonb_typeof(radar->'runs') = 'array' THEN radar->'runs'
    ELSE '[]'::jsonb
  END AS runs
  FROM legacy
)
INSERT INTO wiki_financing_radar_runs (
  run_key, status, started_at, finished_at, sort_order, data
)
SELECT
  COALESCE(NULLIF(run->>'id', ''), NULLIF(run->>'runId', ''), md5(run::text)),
  COALESCE(run->>'status', ''),
  CASE
    WHEN COALESCE(NULLIF(run->>'startedAt', ''), NULLIF(run->>'at', ''), run->>'createdAt', '')
      ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN COALESCE(NULLIF(run->>'startedAt', ''), NULLIF(run->>'at', ''), run->>'createdAt')::timestamptz
    ELSE NULL
  END,
  CASE WHEN COALESCE(NULLIF(run->>'finishedAt', ''), run->>'completedAt', '')
    ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN COALESCE(NULLIF(run->>'finishedAt', ''), run->>'completedAt')::timestamptz ELSE NULL END,
  ordinal - 1,
  run
FROM source
CROSS JOIN LATERAL jsonb_array_elements(runs) WITH ORDINALITY AS item(run, ordinal)
WHERE jsonb_typeof(run) = 'object'
ON CONFLICT (run_key) DO NOTHING;
