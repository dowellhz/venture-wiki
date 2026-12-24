ALTER TABLE wiki_job_execution_receipts
  ADD COLUMN entry_id TEXT NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION capture_wiki_job_execution_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  task_id_value TEXT;
  candidate_key_value TEXT;
  attempt_id_value TEXT;
  entry_id_value TEXT;
BEGIN
  IF OLD.status = 'running' AND OLD.lease_id <> '' AND (
    NEW.status IN ('completed', 'failed', 'cancelled', 'queued')
    OR NEW.lease_id IS DISTINCT FROM OLD.lease_id
  ) THEN
    IF OLD.job_type = 'ingest-materials'
      AND COALESCE(OLD.payload #>> '{radarTask,taskId}', '') <> ''
      AND COALESCE(OLD.payload #>> '{radarTask,candidateKey}', '') <> ''
      AND COALESCE(OLD.payload #>> '{radarTask,attemptId}', '') = OLD.id THEN
      task_id_value := OLD.payload #>> '{radarTask,taskId}';
      candidate_key_value := OLD.payload #>> '{radarTask,candidateKey}';
      attempt_id_value := OLD.payload #>> '{radarTask,attemptId}';
      entry_id_value := '';
    ELSIF OLD.job_type = 'financing-radar-scan' THEN
      task_id_value := 'financing-radar-scan:v1:' || OLD.id;
      candidate_key_value := '';
      attempt_id_value := OLD.id;
      entry_id_value := '';
    ELSIF OLD.job_type IN (
      'company-directory-classification', 'wiki-lint-fact-audit',
      'wiki-lint-remediation', 'company-ceo-recovery', 'person-ceo-enrichment'
    ) THEN
      entry_id_value := CASE WHEN OLD.job_type = 'person-ceo-enrichment'
        THEN COALESCE(OLD.payload->>'companyId', '')
        ELSE COALESCE(OLD.payload->>'entryId', '') END;
      IF entry_id_value = '' THEN RETURN NEW; END IF;
      task_id_value := '';
      candidate_key_value := '';
      attempt_id_value := OLD.id;
    ELSE
      RETURN NEW;
    END IF;

    INSERT INTO wiki_job_execution_receipts(
      job_id, lease_id, job_type, terminal_status, task_id, candidate_key,
      attempt_id, lease_expires_at, terminal_at, entry_id
    ) VALUES (
      OLD.id,
      OLD.lease_id,
      OLD.job_type,
      CASE
        WHEN NEW.status IN ('completed', 'failed', 'cancelled') THEN NEW.status
        WHEN NEW.status = 'queued' THEN 'requeued'
        ELSE 'superseded'
      END,
      task_id_value,
      candidate_key_value,
      attempt_id_value,
      OLD.lease_expires_at,
      COALESCE(NEW.completed_at, NEW.updated_at, clock_timestamp()),
      entry_id_value
    ) ON CONFLICT(job_id, lease_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
