ALTER TABLE wiki_us_company_radar_candidates
  ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 0;

UPDATE wiki_us_company_radar_candidates
SET revision = GREATEST(
  revision,
  CASE
    WHEN COALESCE(data->>'workflowRevision', '') ~ '^[0-9]+$'
      THEN (data->>'workflowRevision')::BIGINT
    ELSE 0
  END
);
