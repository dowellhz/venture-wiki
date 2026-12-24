UPDATE wiki_financing_radar_candidates
SET next_action = CASE
      WHEN workflow_outcome IN ('published', 'archived', 'failed') THEN ''
      WHEN data #> '{workflow,nextAction}' IS NOT NULL
        THEN COALESCE(data #>> '{workflow,nextAction}', '')
      ELSE next_action
    END,
    next_action_at = CASE
      WHEN workflow_outcome IN ('published', 'archived', 'failed') THEN NULL
      WHEN pg_input_is_valid(data #>> '{workflow,nextActionAt}', 'timestamp with time zone')
        THEN (data #>> '{workflow,nextActionAt}')::timestamptz
      ELSE next_action_at
    END,
    updated_at = GREATEST(
      updated_at,
      CASE
        WHEN pg_input_is_valid(data #>> '{workflow,updatedAt}', 'timestamp with time zone')
          THEN (data #>> '{workflow,updatedAt}')::timestamptz
        ELSE updated_at
      END
    ),
    data = CASE
      WHEN workflow_outcome IN ('published', 'archived', 'failed') THEN
        jsonb_set(
          data,
          '{workflow}',
          COALESCE(data->'workflow', '{}'::jsonb)
            || jsonb_build_object('nextAction', '', 'nextActionAt', ''),
          true
        )
      ELSE data
    END;
