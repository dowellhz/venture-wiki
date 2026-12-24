-- Keep directory polling independent of the volume of archived candidate evidence.
CREATE INDEX IF NOT EXISTS wiki_us_company_radar_activity_idx
  ON wiki_us_company_radar_candidates (sort_order, updated_at DESC NULLS LAST, id)
  WHERE data->>'ingestStatus' IN ('queued', 'running');

ANALYZE wiki_us_company_radar_candidates;
