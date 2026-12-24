-- Match the draft branch of the source-to-budget lookup without reading retained evidence.
CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidate_draft_idx
  ON wiki_financing_radar_candidates ((data->>'autoIngestDraftId'));

ANALYZE wiki_financing_radar_candidates;
