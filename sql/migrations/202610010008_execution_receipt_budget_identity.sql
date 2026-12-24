-- Forward-only trigger replacement. Historical receipts with an empty budget
-- identity are intentionally retained for explicit audit instead of guessing a
-- candidate from mutable current state.

CREATE OR REPLACE FUNCTION capture_wiki_job_execution_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  task_id_value TEXT;
  candidate_key_value TEXT;
  attempt_id_value TEXT;
  entry_id_value TEXT;
  candidate_count INTEGER;
  candidate_workflow_outcome TEXT;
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

      SELECT count(*)::INTEGER,
        min(candidate_key),
        min(COALESCE(data->>'autoIngestTaskId', '')),
        min(workflow_outcome)
      INTO candidate_count, candidate_key_value, task_id_value, candidate_workflow_outcome
      FROM (
        SELECT candidate_key, data, workflow_outcome
        FROM wiki_financing_radar_candidates
        WHERE data->>'autoIngestEntryId' = entry_id_value
        ORDER BY candidate_key
        LIMIT 2
        FOR SHARE
      ) candidate_rows;
      IF candidate_count <> 1
        OR candidate_workflow_outcome IS DISTINCT FROM 'published'
        OR COALESCE(task_id_value, '') = '' THEN
        task_id_value := '';
        candidate_key_value := '';
      END IF;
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

CREATE OR REPLACE FUNCTION capture_relation_projection_execution_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  execution_id_value TEXT;
  task_id_value TEXT := '';
  candidate_key_value TEXT := '';
  candidate_count INTEGER;
  candidate_workflow_outcome TEXT;
BEGIN
  execution_id_value := COALESCE(OLD.data->>'executionId', '');
  IF OLD.status = 'running'
    AND execution_id_value <> ''
    AND OLD.owner_type = 'wiki_entry'
    AND OLD.owner_id <> ''
    AND OLD.projector_key IN ('ai_relation_extraction_v1', 'content_connection_planner_v1')
    AND (
      NEW.status IN ('completed', 'failed', 'dead_letter')
      OR COALESCE(NEW.data->>'executionId', '') IS DISTINCT FROM execution_id_value
    ) THEN
    IF OLD.projector_key = 'ai_relation_extraction_v1' THEN
      SELECT count(*)::INTEGER,
        min(candidate_key),
        min(COALESCE(data->>'autoIngestTaskId', '')),
        min(workflow_outcome)
      INTO candidate_count, candidate_key_value, task_id_value, candidate_workflow_outcome
      FROM (
        SELECT candidate_key, data, workflow_outcome
        FROM wiki_financing_radar_candidates
        WHERE data->>'autoIngestEntryId' = OLD.owner_id
        ORDER BY candidate_key
        LIMIT 2
        FOR SHARE
      ) candidate_rows;
      IF candidate_count <> 1
        OR candidate_workflow_outcome IS DISTINCT FROM 'published'
        OR COALESCE(task_id_value, '') = '' THEN
        task_id_value := '';
        candidate_key_value := '';
      END IF;
    END IF;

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
      task_id_value,
      candidate_key_value,
      OLD.id,
      OLD.lease_expires_at,
      COALESCE(NEW.updated_at, clock_timestamp()),
      OLD.owner_id
    ) ON CONFLICT(job_id, lease_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
