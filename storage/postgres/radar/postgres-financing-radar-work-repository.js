"use strict";

const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockRadarCandidateExecution } = require("./postgres-radar-candidate-execution-guard.js");
const { canWorkOnFailedCandidate, EXPIRED_DRAFT_WORK_PURPOSE } = require("../../../shared/radar-candidate-work-policy.js");
const { readRadarDraftApprovalBinding } = require("./postgres-radar-draft-approval-guard.js");

const { validateCandidateSourceCheckpointPatch, MANUAL_EVIDENCE_WORK_PURPOSE } = require("../../../shared/radar-candidate-source-checkpoint.js");

const EXPIRED_DRAFT_CANDIDATE_GUARD = `
  candidate.workflow_outcome NOT IN ('published', 'archived')
  AND COALESCE(candidate.data #>> '{workflow,outcome}', '') NOT IN ('published', 'archived')
  AND candidate.auto_ingest_status NOT IN ('queued', 'running', 'succeeded')
  AND COALESCE(candidate.data->>'autoIngestStatus', '') NOT IN ('queued', 'running', 'succeeded')
  AND COALESCE(candidate.data->>'autoIngestEntryId', '') = ''
  AND (
    COALESCE(candidate.data->>'autoIngestJobId', '') = ''
    OR EXISTS (SELECT 1 FROM wiki_jobs job WHERE job.id=candidate.data->>'autoIngestJobId'
      AND job.status IN ('completed', 'failed', 'cancelled'))
  )
`;

const DEFAULT_LEASE_DURATION_MS = 15 * 60 * 1000;

function createPostgresFinancingRadarWorkRepository({
  withClient,
  ensureSchema,
  candidateKey,
  dateOrNull
} = {}) {
  async function listExpiredDraftRadarCandidates(reasons, limit) {
    await ensureSchema?.();
    // An uncorrelated array subquery reads archived draft JSON once per batch.
    // A direct join can rescan every draft for each candidate on PostgreSQL 16.
    const result = await withClient(client => client.query(`
      SELECT candidate.data || jsonb_build_object('storageKey', candidate.candidate_key) AS data
      FROM wiki_financing_radar_candidates candidate
      WHERE ${EXPIRED_DRAFT_CANDIDATE_GUARD}
        AND (candidate.lease_id = '' OR candidate.lease_expires_at IS NULL OR candidate.lease_expires_at <= now())
        AND candidate.data->>'autoIngestDraftId' = ANY(ARRAY(
          SELECT draft.id FROM wiki_drafts draft
          WHERE draft.draft_type = '公司'
            AND COALESCE(NULLIF(draft.data->>'lifecycleStatus', ''), draft.status) = '已归档'
            AND draft.data->>'archiveReason' = ANY($1::text[])
        ))
      ORDER BY candidate.candidate_key
      LIMIT $2
    `, [reasons, limit]));
    return result.rows.map(row => row.data);
  }

  async function claimCandidateWork(candidates = [], options = {}) {
    const candidateKeys = Array.from(new Set((candidates || []).map(candidateKey).filter(Boolean)));
    const leaseId = String(options.leaseId || "").trim();
    if (!candidateKeys.length || !leaseId) return null;
    await ensureSchema?.();
    const leaseDuration = normalizeLeaseDuration(options.leaseDurationMs);
    const purpose = String(options.purpose || "radar_candidate_work").trim();
    const row = await withClient((client) => withTransaction(client, async (tx) => {
      const result = await tx.query(`
        WITH work_clock AS MATERIALIZED (SELECT clock_timestamp() AS at), selected AS (
          SELECT candidate_key
          FROM wiki_financing_radar_candidates candidate CROSS JOIN work_clock
          WHERE candidate_key = ANY($1::text[])
            AND workflow_outcome NOT IN ('published', 'archived')
            AND (workflow_outcome <> 'failed' OR $5::boolean)
            AND (NOT $5::boolean OR COALESCE(data->>'autoIngestJobId', '') = ''
              OR EXISTS (SELECT 1 FROM wiki_jobs WHERE id=candidate.data->>'autoIngestJobId'
                AND status IN ('completed', 'failed', 'cancelled')))
            AND (NOT $6::boolean OR (${EXPIRED_DRAFT_CANDIDATE_GUARD}))
            AND ($6::boolean OR next_action_at IS NULL OR next_action_at <= work_clock.at)
            AND (lease_id = '' OR lease_expires_at IS NULL OR lease_expires_at <= work_clock.at)
          ORDER BY array_position($1::text[], candidate_key), sort_order, updated_at, candidate_key
          LIMIT 1
          FOR UPDATE OF candidate SKIP LOCKED
        )
        UPDATE wiki_financing_radar_candidates candidate
        SET version = candidate.version + 1,
            lease_id = $2,
            lease_expires_at = work_clock.at + $3::double precision * interval '1 millisecond',
            updated_at = work_clock.at,
            work_checkpoint = COALESCE(candidate.work_checkpoint, '{}'::jsonb) || jsonb_build_object(
              'purpose', $4::text,
              'step', 'claimed',
              'claimedAt', work_clock.at::text
            ),
            data = COALESCE(candidate.data, '{}'::jsonb) || jsonb_build_object(
              'workflowWork', jsonb_build_object(
                'status', 'claimed',
                'purpose', $4::text,
                'leaseId', $2::text,
                'leaseExpiresAt', (work_clock.at + $3::double precision * interval '1 millisecond')::text,
                'claimedAt', work_clock.at::text,
                'version', candidate.version + 1
              )
            )
        FROM selected CROSS JOIN work_clock
        WHERE candidate.candidate_key = selected.candidate_key
        RETURNING candidate.*
      `, [candidateKeys, leaseId, leaseDuration, purpose, canWorkOnFailedCandidate(purpose), purpose === EXPIRED_DRAFT_WORK_PURPOSE]);
      return result?.rows?.[0] || null;
    }));
    return mapWorkRow(row);
  }

  async function checkpointCandidateWork(work = {}, checkpointPatch = {}, options = {}) {
    if (!validWork(work) || !checkpointPatch || typeof checkpointPatch !== "object") return null;
    const leaseDuration = normalizeLeaseDuration(options.leaseDurationMs);
    const checkpointJson = JSON.stringify(checkpointPatch);
    const sourceUpdate = options.candidateSourcePatch ? validateCandidateSourceCheckpointPatch(options.candidateSourcePatch) : null;
    if (sourceUpdate && !sourceUpdate.ok) throw new Error(sourceUpdate.error);
    const sourceJson = JSON.stringify(sourceUpdate?.patch || {});
    const result = await withOwnedWork(work, (tx) => tx.query(`
      WITH work_clock AS MATERIALIZED (SELECT clock_timestamp() AS at)
      UPDATE wiki_financing_radar_candidates
      SET version = version + 1,
          lease_expires_at = work_clock.at + $4::double precision * interval '1 millisecond',
          updated_at = work_clock.at,
          work_checkpoint = COALESCE(work_checkpoint, '{}'::jsonb) || ($3::jsonb - 'purpose'),
          data = COALESCE(data, '{}'::jsonb) || $6::jsonb || jsonb_build_object(
            'workflowWork', COALESCE(data->'workflowWork', '{}'::jsonb) || jsonb_build_object(
              'status', 'running',
              'leaseExpiresAt', (work_clock.at + $4::double precision * interval '1 millisecond')::text,
              'updatedAt', work_clock.at::text,
              'version', version + 1,
              'checkpoint', COALESCE(work_checkpoint, '{}'::jsonb) || ($3::jsonb - 'purpose')
            )
          )
      FROM work_clock
      WHERE candidate_key = $1
        AND version = $2::bigint
        AND lease_id = $5
        AND lease_expires_at > clock_timestamp()
        AND ($6::jsonb = '{}'::jsonb OR work_checkpoint->>'purpose' = $7)
      RETURNING wiki_financing_radar_candidates.*
    `, [work.candidateKey, Number(work.version), checkpointJson, leaseDuration, work.leaseId, sourceJson, MANUAL_EVIDENCE_WORK_PURPOSE]));
    return mapWorkRow(result?.rows?.[0] || null);
  }

  async function releaseCandidateWork(work = {}, input = {}) {
    if (!validWork(work)) return null;
    const candidatePatch = input.candidatePatch && typeof input.candidatePatch === "object"
      ? input.candidatePatch
      : {};
    const checkpointPatch = input.checkpoint && typeof input.checkpoint === "object"
      ? input.checkpoint
      : {};
    const candidateJson = JSON.stringify(candidatePatch);
    const checkpointJson = JSON.stringify(checkpointPatch);
    const nextActionAt = normalizeDate(candidatePatch.workflow?.nextActionAt, dateOrNull);
    const status = String(input.status || "completed").trim();
    const outcome = String(input.outcome || "").trim();
    const result = await withOwnedWork(work, (tx) => tx.query(`
      WITH work_clock AS MATERIALIZED (SELECT clock_timestamp() AS at)
      UPDATE wiki_financing_radar_candidates
      SET version = version + 1,
          lease_id = '',
          lease_expires_at = NULL,
          updated_at = work_clock.at,
          company_name = CASE WHEN $3::jsonb ? 'companyName' THEN COALESCE($3::jsonb->>'companyName', '') ELSE company_name END,
          status = CASE WHEN $3::jsonb ? 'status' THEN COALESCE($3::jsonb->>'status', '') ELSE status END,
          auto_ingest_status = CASE WHEN $3::jsonb ? 'autoIngestStatus' THEN COALESCE($3::jsonb->>'autoIngestStatus', '') ELSE auto_ingest_status END,
          financing_date = CASE WHEN $3::jsonb ? 'financingDate' THEN COALESCE($3::jsonb->>'financingDate', '') ELSE financing_date END,
          source_url = CASE WHEN $3::jsonb ? 'sourceUrl' THEN COALESCE($3::jsonb->>'sourceUrl', '') ELSE source_url END,
          workflow_stage = COALESCE(NULLIF($3::jsonb #>> '{workflow,stage}', ''), workflow_stage),
          workflow_outcome = COALESCE(NULLIF($3::jsonb #>> '{workflow,outcome}', ''), workflow_outcome),
          blocking_code = CASE WHEN $3::jsonb #> '{workflow,blockingCode}' IS NOT NULL
            THEN COALESCE($3::jsonb #>> '{workflow,blockingCode}', '') ELSE blocking_code END,
          next_action = CASE WHEN $3::jsonb #> '{workflow,nextAction}' IS NOT NULL
            THEN COALESCE($3::jsonb #>> '{workflow,nextAction}', '') ELSE next_action END,
          next_action_at = CASE WHEN $3::jsonb #> '{workflow,nextActionAt}' IS NOT NULL
            THEN $5::timestamptz ELSE next_action_at END,
          work_checkpoint = COALESCE(work_checkpoint, '{}'::jsonb) || ($4::jsonb - 'purpose'),
          data = COALESCE(data, '{}'::jsonb) || $3::jsonb || jsonb_build_object(
            'workflowWork', COALESCE(data->'workflowWork', '{}'::jsonb) || jsonb_build_object(
              'status', $6::text,
              'outcome', $7::text,
              'leaseId', '',
              'leaseExpiresAt', '',
              'updatedAt', work_clock.at::text,
              'version', version + 1,
              'checkpoint', COALESCE(work_checkpoint, '{}'::jsonb) || ($4::jsonb - 'purpose')
            )
          )
      FROM work_clock
      WHERE candidate_key = $1
        AND version = $2::bigint
        AND lease_id = $8
        AND lease_expires_at > clock_timestamp()
        AND (
          work_checkpoint->>'purpose' IS DISTINCT FROM $9
          OR $3::jsonb #>> '{workflow,outcome}' IS DISTINCT FROM 'archived'
          OR EXISTS (
            SELECT 1 FROM wiki_drafts draft
            WHERE draft.id = wiki_financing_radar_candidates.data->>'autoIngestDraftId'
              AND draft.id = $4::jsonb #>> '{expiredDraft,draftId}'
              AND draft.draft_type = '公司'
              AND COALESCE(NULLIF(draft.data->>'lifecycleStatus', ''), draft.status) = '已归档'
              AND draft.data->>'archiveReason' = $4::jsonb #>> '{expiredDraft,reason}'
          )
        )
        AND (COALESCE(data->>'autoIngestTaskId', '') = '' OR NOT ($3::jsonb ? 'autoIngestTaskId')
          OR data->>'autoIngestTaskId' = $3::jsonb->>'autoIngestTaskId')
      RETURNING wiki_financing_radar_candidates.*
    `, [
      work.candidateKey,
      Number(work.version),
      candidateJson,
      checkpointJson,
      nextActionAt,
      status,
      outcome,
      work.leaseId,
      EXPIRED_DRAFT_WORK_PURPOSE
    ]));
    return mapWorkRow(result?.rows?.[0] || null);
  }

  function withOwnedWork(work, action) {
    return withClient(client => withTransaction(client, async tx => {
      const owned = await lockRadarCandidateExecution(tx, work);
      return owned.ok ? action(tx) : null;
    }));
  }

  async function listManualEvidenceRecoveryCandidates({ afterCandidateKey = "" } = {}) {
    await ensureSchema?.();
    const result = await withClient(client => client.query(`
      SELECT candidate_key, data->>'id' AS candidate_id, work_checkpoint
      FROM wiki_financing_radar_candidates
      WHERE workflow_outcome NOT IN ('published', 'archived')
        AND candidate_key > $1
        AND (COALESCE(data->>'autoIngestJobId', '') = '' OR EXISTS (
          SELECT 1 FROM wiki_jobs WHERE id=wiki_financing_radar_candidates.data->>'autoIngestJobId'
            AND status IN ('completed', 'failed', 'cancelled')))
        AND (work_checkpoint #> '{manualEvidenceProgress,fetchBudget}' IS NOT NULL
          OR work_checkpoint #>> '{manualEvidenceRequest,mode}' = 'reevaluate')
        AND COALESCE(work_checkpoint #>> '{manualEvidenceRecovery,blocked}', 'false') <> 'true'
        AND COALESCE(work_checkpoint #>> '{manualEvidenceRecovery,attempts}', '0') IN ('0', '1', '2')
        AND CASE WHEN jsonb_typeof(work_checkpoint #> '{manualEvidenceRecovery,nextAttemptAt}') = 'number'
          THEN (work_checkpoint #>> '{manualEvidenceRecovery,nextAttemptAt}')::numeric <= extract(epoch FROM clock_timestamp()) * 1000
          ELSE NOT (work_checkpoint ? 'manualEvidenceRecovery') END
        AND COALESCE(work_checkpoint #>> '{manualEvidence,stage}', '') <> 'evaluated'
        AND (lease_id = '' OR lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp())
        AND (next_action_at IS NULL OR next_action_at <= clock_timestamp())
      ORDER BY candidate_key LIMIT 100
    `, [String(afterCandidateKey)]));
    return (result.rows || []).map(row => ({ candidateKey: row.candidate_key, candidateId: row.candidate_id, checkpoint: row.work_checkpoint }));
  }

  return { checkCandidateWork: async work => validWork(work) && Boolean(await withOwnedWork(work, async () => true)),
    listExpiredDraftRadarCandidates, listManualEvidenceRecoveryCandidates, claimCandidateWork, checkpointCandidateWork, releaseCandidateWork,
    readDraftApprovalBinding: draftId => withClient(client => readRadarDraftApprovalBinding(client, draftId)) };
}

function mapWorkRow(row = null) {
  if (!row) return null;
  return {
    candidate: { ...(row.data || {}), ...(row.candidate_key ? { storageKey: row.candidate_key } : {}) },
    work: {
      candidateKey: row.candidate_key,
      version: Number(row.version || 0),
      leaseId: row.lease_id || "",
      leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at).toISOString() : "",
      checkpoint: row.work_checkpoint || {},
      purpose: row.work_checkpoint?.purpose || ""
    }
  };
}

function validWork(work = {}) {
  return Boolean(work.candidateKey && work.leaseId && Number.isFinite(Number(work.version)));
}

function normalizeLeaseDuration(value) {
  const duration = Number(value);
  return Number.isFinite(duration) && duration > 0 ? duration : DEFAULT_LEASE_DURATION_MS;
}

function normalizeDate(value, dateOrNull) {
  if (value === undefined || value === null || value === "") return null;
  return dateOrNull?.(value) || null;
}

module.exports = {
  DEFAULT_LEASE_DURATION_MS,
  createPostgresFinancingRadarWorkRepository
};
