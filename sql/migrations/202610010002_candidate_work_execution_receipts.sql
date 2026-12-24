ALTER TABLE wiki_job_execution_receipts
  DROP CONSTRAINT wiki_job_execution_receipts_terminal_status_check;

ALTER TABLE wiki_job_execution_receipts
  ADD CONSTRAINT wiki_job_execution_receipts_terminal_status_check
  CHECK (terminal_status IN (
    'completed', 'failed', 'cancelled', 'requeued', 'superseded', 'released', 'expired'
  ));

CREATE OR REPLACE FUNCTION capture_wiki_radar_candidate_execution_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  task_id_value TEXT;
  receipt_job_id TEXT;
  attempt_id_value TEXT;
BEGIN
  task_id_value := COALESCE(OLD.data->>'autoIngestTaskId', '');
  receipt_job_id := 'candidate-work:' || OLD.candidate_key;
  attempt_id_value := OLD.lease_id;
  IF OLD.lease_id <> ''
    AND NEW.lease_id IS DISTINCT FROM OLD.lease_id
    AND task_id_value <> '' THEN
    INSERT INTO wiki_job_execution_receipts(
      job_id, lease_id, job_type, terminal_status, task_id, candidate_key,
      attempt_id, lease_expires_at, terminal_at
    ) VALUES (
      receipt_job_id,
      OLD.lease_id,
      'radar-candidate-work',
      CASE WHEN NEW.lease_id = '' THEN 'released' ELSE 'superseded' END,
      task_id_value,
      OLD.candidate_key,
      attempt_id_value,
      OLD.lease_expires_at,
      COALESCE(NEW.updated_at, clock_timestamp())
    ) ON CONFLICT(job_id, lease_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS wiki_radar_candidates_capture_execution_receipt
  ON wiki_financing_radar_candidates;
CREATE TRIGGER wiki_radar_candidates_capture_execution_receipt
AFTER UPDATE OF lease_id ON wiki_financing_radar_candidates
FOR EACH ROW EXECUTE FUNCTION capture_wiki_radar_candidate_execution_receipt();
