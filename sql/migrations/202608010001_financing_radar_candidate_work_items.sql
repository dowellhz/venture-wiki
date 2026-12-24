ALTER TABLE wiki_financing_radar_candidates
  ADD COLUMN IF NOT EXISTS workflow_stage TEXT NOT NULL DEFAULT 'discovered',
  ADD COLUMN IF NOT EXISTS workflow_outcome TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS blocking_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS next_action TEXT NOT NULL DEFAULT 'evaluate_evidence',
  ADD COLUMN IF NOT EXISTS next_action_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS work_checkpoint JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;

UPDATE wiki_financing_radar_candidates
SET workflow_stage = CASE
      WHEN COALESCE(data #>> '{workflow,stage}', '') <> '' THEN data #>> '{workflow,stage}'
      WHEN COALESCE(NULLIF(data->>'entryId', ''), NULLIF(data->>'autoIngestEntryId', ''), '') <> '' THEN 'published'
      WHEN auto_ingest_status = 'suppressed' OR COALESCE(data->>'archivedAt', '') <> '' THEN 'archived'
      WHEN auto_ingest_status = 'failed' AND data->>'autoIngestDisposition' = 'final' THEN 'terminal_failed'
      WHEN data->>'autoIngestDisposition' = 'recoverable-draft' OR COALESCE(data->>'autoIngestDraftId', '') <> '' THEN 'draft_recoverable'
      WHEN data->>'autoIngestDisposition' = 'evidence-exhausted' THEN 'evidence_pending'
      WHEN auto_ingest_status = 'running' THEN 'generating'
      WHEN auto_ingest_status = 'retrying' THEN 'ready_for_ingest'
      WHEN data->>'sourceEvidenceHydrationStatus' = 'failed' THEN 'evidence_pending'
      ELSE 'discovered'
    END,
    workflow_outcome = CASE
      WHEN COALESCE(data #>> '{workflow,outcome}', '') <> '' THEN data #>> '{workflow,outcome}'
      WHEN COALESCE(NULLIF(data->>'entryId', ''), NULLIF(data->>'autoIngestEntryId', ''), '') <> '' THEN 'published'
      WHEN auto_ingest_status = 'suppressed' OR COALESCE(data->>'archivedAt', '') <> '' THEN 'archived'
      WHEN auto_ingest_status = 'failed' AND data->>'autoIngestDisposition' = 'final' THEN 'failed'
      WHEN data->>'autoIngestDisposition' IN ('recoverable-draft', 'evidence-exhausted')
        OR auto_ingest_status = 'retrying'
        OR data->>'sourceEvidenceHydrationStatus' = 'failed' THEN 'blocked'
      ELSE 'pending'
    END,
    blocking_code = COALESCE(
      NULLIF(data #>> '{workflow,blockingCode}', ''),
      NULLIF(data->>'autoIngestFailureCategory', ''),
      ''
    ),
    next_action = CASE
      WHEN COALESCE(data #>> '{workflow,nextAction}', '') <> '' THEN data #>> '{workflow,nextAction}'
      WHEN COALESCE(NULLIF(data->>'entryId', ''), NULLIF(data->>'autoIngestEntryId', ''), '') <> '' THEN ''
      WHEN auto_ingest_status = 'suppressed' OR COALESCE(data->>'archivedAt', '') <> '' THEN ''
      WHEN auto_ingest_status = 'failed' AND data->>'autoIngestDisposition' = 'final' THEN ''
      WHEN data->>'autoIngestDisposition' = 'recoverable-draft' THEN 'repair_retained_draft'
      WHEN data->>'autoIngestDisposition' = 'evidence-exhausted' THEN 'await_new_evidence'
      WHEN auto_ingest_status = 'running' THEN 'continue_generation'
      WHEN auto_ingest_status = 'retrying' THEN 'retry_ingest'
      WHEN data->>'sourceEvidenceHydrationStatus' = 'failed' THEN 'hydrate_evidence'
      ELSE 'evaluate_evidence'
    END,
    next_action_at = CASE
      WHEN COALESCE(data #>> '{workflow,nextActionAt}', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
        THEN (data #>> '{workflow,nextActionAt}')::timestamptz
      WHEN COALESCE(data->>'sourceEvidenceHydrationNextRetryAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
        THEN (data->>'sourceEvidenceHydrationNextRetryAt')::timestamptz
      WHEN COALESCE(data->>'autoIngestNextRetryAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
        THEN (data->>'autoIngestNextRetryAt')::timestamptz
      ELSE NULL
    END;

CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidates_work_idx
  ON wiki_financing_radar_candidates(workflow_outcome, next_action_at, lease_expires_at, sort_order)
  WHERE workflow_outcome IN ('pending', 'blocked');

CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidates_lease_idx
  ON wiki_financing_radar_candidates(lease_expires_at)
  WHERE lease_id <> '';
