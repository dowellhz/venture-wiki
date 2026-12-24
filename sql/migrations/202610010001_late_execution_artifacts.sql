CREATE TABLE wiki_job_execution_receipts (
  job_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  job_type TEXT NOT NULL,
  terminal_status TEXT NOT NULL CHECK (terminal_status IN ('completed', 'failed', 'cancelled', 'requeued', 'superseded')),
  task_id TEXT NOT NULL DEFAULT '',
  candidate_key TEXT NOT NULL DEFAULT '',
  attempt_id TEXT NOT NULL DEFAULT '',
  lease_expires_at TIMESTAMPTZ,
  terminal_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(job_id, lease_id)
);

CREATE INDEX wiki_job_execution_receipts_task_idx
  ON wiki_job_execution_receipts(task_id, terminal_at DESC, job_id, lease_id)
  WHERE task_id <> '';

CREATE TABLE wiki_late_task_artifacts (
  task_id TEXT NOT NULL,
  request_key TEXT NOT NULL CHECK (request_key ~ '^[a-f0-9]{64}$'),
  job_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  candidate_key TEXT NOT NULL,
  artifact_kind TEXT NOT NULL CHECK (artifact_kind <> '' AND length(artifact_kind) <= 128),
  input_revision TEXT NOT NULL CHECK (input_revision <> '' AND length(input_revision) <= 256),
  budget_request_revision TEXT NOT NULL CHECK (budget_request_revision ~ '^[a-f0-9]{64}$'),
  reservation_id TEXT NOT NULL DEFAULT '',
  digest TEXT NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(task_id, request_key),
  FOREIGN KEY(job_id, lease_id) REFERENCES wiki_job_execution_receipts(job_id, lease_id) ON DELETE RESTRICT,
  FOREIGN KEY(task_id, request_key) REFERENCES wiki_task_artifact_bindings(task_id, request_key) ON DELETE RESTRICT
);

CREATE INDEX wiki_late_task_artifacts_observation_idx
  ON wiki_late_task_artifacts(created_at DESC, task_id, request_key);

CREATE OR REPLACE FUNCTION capture_wiki_job_execution_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'running' AND OLD.lease_id <> '' AND (
    NEW.status IN ('completed', 'failed', 'cancelled', 'queued')
    OR NEW.lease_id IS DISTINCT FROM OLD.lease_id
  ) AND OLD.job_type = 'ingest-materials'
    AND COALESCE(OLD.payload #>> '{radarTask,taskId}', '') <> ''
    AND COALESCE(OLD.payload #>> '{radarTask,candidateKey}', '') <> ''
    AND COALESCE(OLD.payload #>> '{radarTask,attemptId}', '') = OLD.id THEN
    INSERT INTO wiki_job_execution_receipts(
      job_id, lease_id, job_type, terminal_status, task_id, candidate_key,
      attempt_id, lease_expires_at, terminal_at
    ) VALUES (
      OLD.id,
      OLD.lease_id,
      OLD.job_type,
      CASE
        WHEN NEW.status IN ('completed', 'failed', 'cancelled') THEN NEW.status
        WHEN NEW.status = 'queued' THEN 'requeued'
        ELSE 'superseded'
      END,
      COALESCE(OLD.payload #>> '{radarTask,taskId}', ''),
      COALESCE(OLD.payload #>> '{radarTask,candidateKey}', ''),
      COALESCE(OLD.payload #>> '{radarTask,attemptId}', ''),
      OLD.lease_expires_at,
      COALESCE(NEW.completed_at, NEW.updated_at, clock_timestamp())
    ) ON CONFLICT(job_id, lease_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS wiki_jobs_capture_execution_receipt ON wiki_jobs;
CREATE TRIGGER wiki_jobs_capture_execution_receipt
AFTER UPDATE OF status, lease_id ON wiki_jobs
FOR EACH ROW EXECUTE FUNCTION capture_wiki_job_execution_receipt();
