CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidate_job_idx
  ON wiki_financing_radar_candidates ((data->>'autoIngestJobId'));

CREATE INDEX IF NOT EXISTS wiki_pipeline_stage_recovery_status_idx
  ON wiki_pipeline_stage_checkpoints (namespace, status, created_at, task_id);

CREATE INDEX IF NOT EXISTS wiki_pipeline_stage_recovery_job_idx
  ON wiki_pipeline_stage_checkpoints (namespace, (data->>'jobId'), owner_id);
