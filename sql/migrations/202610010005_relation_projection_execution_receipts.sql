CREATE OR REPLACE FUNCTION capture_relation_projection_execution_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  execution_id_value TEXT;
BEGIN
  execution_id_value := COALESCE(OLD.data->>'executionId', '');
  IF OLD.status = 'running'
    AND execution_id_value <> ''
    AND OLD.owner_type = 'wiki_entry'
    AND OLD.owner_id <> ''
    AND OLD.projector_key = 'ai_relation_extraction_v1'
    AND (
      NEW.status IN ('completed', 'failed', 'dead_letter')
      OR COALESCE(NEW.data->>'executionId', '') IS DISTINCT FROM execution_id_value
    ) THEN
    INSERT INTO wiki_job_execution_receipts(
      job_id, lease_id, job_type, terminal_status, task_id, candidate_key,
      attempt_id, lease_expires_at, terminal_at, entry_id
    ) VALUES (
      OLD.id,
      execution_id_value,
      OLD.projector_key,
      CASE
        WHEN NEW.status = 'completed' THEN 'completed'
        WHEN NEW.status = 'failed' THEN 'requeued'
        WHEN NEW.status = 'dead_letter' THEN 'failed'
        ELSE 'superseded'
      END,
      '',
      '',
      OLD.id,
      OLD.lease_expires_at,
      COALESCE(NEW.updated_at, clock_timestamp()),
      OLD.owner_id
    ) ON CONFLICT(job_id, lease_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS content_relation_projection_tasks_capture_execution_receipt
  ON content_relation_projection_tasks;
CREATE TRIGGER content_relation_projection_tasks_capture_execution_receipt
AFTER UPDATE OF status, data ON content_relation_projection_tasks
FOR EACH ROW EXECUTE FUNCTION capture_relation_projection_execution_receipt();
