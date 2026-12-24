WITH legacy AS (
  SELECT value AS state, updated_at
  FROM wiki_app_state
  WHERE key = 'personDuplicateJudgeWorker'
    AND jsonb_typeof(value) = 'object'
), normalized AS (
  SELECT
    state,
    COALESCE(NULLIF(state->>'runId', ''), 'legacy_person_duplicate_' || md5(state::text)) AS run_id,
    CASE WHEN COALESCE(state->>'lastRunAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN (state->>'lastRunAt')::timestamptz ELSE updated_at END AS finished_at
  FROM legacy
)
INSERT INTO wiki_person_duplicate_review_runs (
  run_id, reason, candidate_pairs, summary, results,
  auto_merged, merge_failures, config, finished_at
)
SELECT
  run_id,
  COALESCE(NULLIF(state->>'lastReason', ''), 'legacy_migration'),
  CASE WHEN COALESCE(state->>'candidatePairs', '') ~ '^[0-9]{1,9}$'
    THEN (state->>'candidatePairs')::integer ELSE 0 END,
  CASE WHEN jsonb_typeof(state->'summary') = 'object' THEN state->'summary' ELSE '{}'::jsonb END,
  CASE WHEN jsonb_typeof(state->'results') = 'array' THEN state->'results' ELSE '[]'::jsonb END,
  CASE WHEN jsonb_typeof(state->'autoMerged') = 'array' THEN state->'autoMerged' ELSE '[]'::jsonb END,
  CASE WHEN jsonb_typeof(state->'mergeFailures') = 'array' THEN state->'mergeFailures' ELSE '[]'::jsonb END,
  jsonb_build_object(
    'enabled', CASE lower(COALESCE(state->>'enabled', ''))
      WHEN 'false' THEN false WHEN 'true' THEN true ELSE true END,
    'intervalMs', CASE WHEN COALESCE(state->>'intervalMs', '') ~ '^[0-9]+$' THEN (state->>'intervalMs')::bigint ELSE 0 END,
    'maxPairs', CASE WHEN COALESCE(state->>'maxPairs', '') ~ '^[0-9]{1,9}$' THEN (state->>'maxPairs')::integer ELSE 0 END,
    'storeResultLimit', CASE WHEN COALESCE(state->>'storeResultLimit', '') ~ '^[0-9]{1,9}$' THEN (state->>'storeResultLimit')::integer ELSE 0 END,
    'autoApplyEnabled', CASE lower(COALESCE(state->>'autoApplyEnabled', ''))
      WHEN 'true' THEN true WHEN 'false' THEN false ELSE false END,
    'autoApplyThreshold', CASE WHEN COALESCE(state->>'autoApplyThreshold', '') ~ '^[0-9]+(?:\.[0-9]+)?$' THEN (state->>'autoApplyThreshold')::numeric ELSE 0 END
  ),
  finished_at
FROM normalized
ON CONFLICT (run_id) DO NOTHING;

WITH legacy AS (
  SELECT value AS state, updated_at
  FROM wiki_app_state
  WHERE key = 'personDuplicateJudgeWorker'
    AND jsonb_typeof(value) = 'object'
), normalized AS (
  SELECT
    state,
    COALESCE(NULLIF(state->>'runId', ''), 'legacy_person_duplicate_' || md5(state::text)) AS run_id,
    CASE WHEN COALESCE(state->>'lastRunAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN (state->>'lastRunAt')::timestamptz ELSE updated_at END AS observed_at
  FROM legacy
)
INSERT INTO wiki_person_duplicate_review_items (
  pair_key, left_person, right_person, decision, review_reason,
  status, last_run_id, first_seen_at, updated_at
)
SELECT
  COALESCE(NULLIF(item->>'pairKey', ''), NULLIF(item->>'id', ''), md5(item::text || ':' || ordinal::text)),
  CASE WHEN jsonb_typeof(item->'left') = 'object' THEN item->'left' ELSE '{}'::jsonb END,
  CASE WHEN jsonb_typeof(item->'right') = 'object' THEN item->'right' ELSE '{}'::jsonb END,
  CASE WHEN jsonb_typeof(item->'decision') = 'object' THEN item->'decision' ELSE '{}'::jsonb END,
  COALESCE(item->>'reviewReason', ''),
  'pending',
  run_id,
  observed_at,
  observed_at
FROM normalized
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(state->'reviewQueue') = 'array' THEN state->'reviewQueue' ELSE '[]'::jsonb END
) WITH ORDINALITY AS source(item, ordinal)
WHERE jsonb_typeof(item) = 'object'
ON CONFLICT (pair_key) DO NOTHING;

WITH legacy AS (
  SELECT value AS state, updated_at
  FROM wiki_app_state
  WHERE key = 'personDuplicateJudgeWorker'
    AND jsonb_typeof(value) = 'object'
), normalized AS (
  SELECT
    state,
    COALESCE(NULLIF(state->>'runId', ''), 'legacy_person_duplicate_' || md5(state::text)) AS run_id,
    updated_at
  FROM legacy
)
INSERT INTO wiki_person_duplicate_review_items (
  pair_key, left_person, right_person, decision, review_reason,
  status, resolution_action, resolution, last_run_id,
  first_seen_at, updated_at, resolved_at, resolved_by
)
SELECT
  COALESCE(NULLIF(item->>'pairKey', ''), NULLIF(item->>'id', ''), md5(item::text || ':' || ordinal::text)),
  jsonb_build_object('id', COALESCE(item->>'leftId', ''), 'title', COALESCE(item->>'leftTitle', '')),
  jsonb_build_object('id', COALESCE(item->>'rightId', ''), 'title', COALESCE(item->>'rightTitle', '')),
  CASE WHEN jsonb_typeof(item->'decision') = 'object' THEN item->'decision' ELSE '{}'::jsonb END,
  '',
  'resolved',
  item->>'action',
  jsonb_build_object('mergeResult', item->'mergeResult'),
  run_id,
  updated_at,
  COALESCE(
    CASE WHEN COALESCE(item->>'resolvedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN (item->>'resolvedAt')::timestamptz ELSE NULL END,
    updated_at
  ),
  COALESCE(
    CASE WHEN COALESCE(item->>'resolvedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN (item->>'resolvedAt')::timestamptz ELSE NULL END,
    updated_at
  ),
  COALESCE(NULLIF(item->>'actor', ''), 'migration')
FROM normalized
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(state->'resolvedReviews') = 'array' THEN state->'resolvedReviews' ELSE '[]'::jsonb END
) WITH ORDINALITY AS source(item, ordinal)
WHERE jsonb_typeof(item) = 'object'
  AND item->>'action' IN ('merge', 'keep_separate')
ON CONFLICT (pair_key) DO NOTHING;
