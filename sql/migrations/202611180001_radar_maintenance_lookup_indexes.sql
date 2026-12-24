-- Candidate bodies contain retained evidence. Resolve bindings through an index
-- instead of repeatedly decompressing every candidate for each finding/entry.
CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidate_entry_idx
  ON wiki_financing_radar_candidates ((data->>'autoIngestEntryId'));

CREATE INDEX IF NOT EXISTS wiki_lint_findings_target_page_idx
  ON wiki_lint_findings (target_type, (id COLLATE "C")) INCLUDE (target_id, status);

ANALYZE wiki_financing_radar_candidates;
ANALYZE wiki_lint_findings;
