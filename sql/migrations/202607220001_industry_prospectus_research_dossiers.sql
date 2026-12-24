CREATE TABLE IF NOT EXISTS industry_prospectus_research_dossiers (
  prospectus_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  sector_key TEXT NOT NULL DEFAULT 'generic',
  claim_count INTEGER NOT NULL DEFAULT 0,
  evidence_count INTEGER NOT NULL DEFAULT 0,
  artifact_count INTEGER NOT NULL DEFAULT 0,
  dossier JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS industry_prospectus_research_dossiers_sector_idx
  ON industry_prospectus_research_dossiers(sector_key, updated_at DESC);
