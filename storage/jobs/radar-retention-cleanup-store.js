"use strict";
const { RADAR_MODEL_BUDGET_NAMESPACE, RADAR_JOB_RECOVERY_NAMESPACE } = require("../../shared/pipeline-checkpoint-contract.js");

function createRadarRetentionCleanupStore({ query } = {}) {
  if (typeof query !== "function") throw new TypeError("query is required");

  async function readCleanupPreview(options = {}) {
    const params = normalizeOptions(options);
    const [financingCandidates, financingRuns, usCandidates, usRuns] = await Promise.all([
      readCount(financingCandidateTargetSql("SELECT COUNT(*)::int AS count FROM target"), [params.candidateMaxAgeMs]),
      readCount(runTargetSql("wiki_financing_radar_runs", "run_key", "started_at", "SELECT COUNT(*)::int AS count FROM target"), [params.maxRuns]),
      readCount(usCandidateTargetSql("SELECT COUNT(*)::int AS count FROM target"), [params.candidateCutoff]),
      readCount(runTargetSql("wiki_us_company_radar_runs", "id", "started_at", "SELECT COUNT(*)::int AS count FROM target"), [params.maxRuns])
    ]);
    return {
      financing: {
        candidates: financingCandidates,
        runs: financingRuns
      },
      usCompany: {
        candidates: usCandidates,
        runs: usRuns
      }
    };
  }

  async function cleanup(options = {}) {
    const params = normalizeOptions(options);
    const [financingCandidates, financingRuns, usCandidates, usRuns] = await Promise.all([
      readCount(financingCandidateTargetSql(`
        DELETE FROM wiki_financing_radar_candidates candidate
        USING target
        WHERE candidate.candidate_key = target.candidate_key
          AND candidate.version = target.version AND candidate.data = target.data
        RETURNING candidate.candidate_key
      `, true), [params.candidateMaxAgeMs]),
      readCount(runTargetSql("wiki_financing_radar_runs", "run_key", "started_at", `
        DELETE FROM wiki_financing_radar_runs run
        USING target
        WHERE run.run_key = target.run_key
        RETURNING run.run_key
      `), [params.maxRuns]),
      readCount(usCandidateTargetSql(`
        DELETE FROM wiki_us_company_radar_candidates candidate
        USING target
        WHERE candidate.id = target.id
        RETURNING candidate.id
      `), [params.candidateCutoff]),
      readCount(runTargetSql("wiki_us_company_radar_runs", "id", "started_at", `
        DELETE FROM wiki_us_company_radar_runs run
        USING target
        WHERE run.id = target.id
        RETURNING run.id
      `), [params.maxRuns])
    ]);
    return {
      financing: {
        candidates: financingCandidates,
        runs: financingRuns
      },
      usCompany: {
        candidates: usCandidates,
        runs: usRuns
      }
    };
  }

  async function readCount(sql, params = []) {
    const result = await query(sql, params);
    if (Number.isFinite(Number(result?.rows?.[0]?.count))) return Number(result.rows[0].count);
    return Array.isArray(result?.rows) ? result.rows.length : 0;
  }

  return {
    cleanup,
    readCleanupPreview
  };
}

function normalizeOptions(options = {}) {
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const maxRuns = Math.max(0, Math.floor(Number(options.maxRuns ?? 50)));
  const candidateMaxAgeMs = Math.max(0, Number(options.candidateMaxAgeMs ?? 180 * 24 * 60 * 60 * 1000));
  return {
    maxRuns,
    candidateMaxAgeMs,
    candidateCutoff: new Date(nowMs - candidateMaxAgeMs).toISOString()
  };
}

function financingCandidateTargetSql(tailSql = "", lock = false) {
  return `
    WITH target AS (
      SELECT candidate.candidate_key, candidate.version, candidate.data
      FROM wiki_financing_radar_candidates candidate
      WHERE updated_at < clock_timestamp() - ($1::bigint * interval '1 millisecond')
        AND (
          auto_ingest_status = 'succeeded'
          OR COALESCE(data #>> '{workflow,outcome}', workflow_outcome) IN ('published', 'archived')
          OR status LIKE '%已存在%'
          OR status = '已归档'
        )
        AND auto_ingest_status NOT IN ('queued', 'running', 'retrying')
        AND COALESCE(data->>'autoIngestStatus', '') NOT IN ('queued', 'running', 'retrying')
        AND COALESCE(data #>> '{workflow,stage}', workflow_stage) NOT IN
          ('generating', 'ingest_queued', 'ready_for_ingest', 'draft_recoverable', 'manual_review')
        AND (lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp())
        AND work_checkpoint = '{}'::jsonb
        AND COALESCE(data->>'autoIngestDraftId', '') = ''
        AND COALESCE(data->>'draftId', '') = ''
        AND COALESCE(data->>'autoIngestNextRetryAt', '') = ''
        AND COALESCE(data #>> '{workflow,nextAction}', '') = ''
        AND COALESCE(data #>> '{autoIngestSuppression,blocked}', 'false') = 'false'
        AND COALESCE(data->>'archiveReason', '') <> 'entry-deleted'
        AND NOT EXISTS (
          SELECT 1 FROM wiki_jobs job
          WHERE job.id = candidate.data->>'autoIngestJobId'
        )
        AND NOT EXISTS (
          SELECT 1 FROM wiki_pipeline_stage_checkpoints checkpoint
          WHERE checkpoint.owner_id = candidate.candidate_key
            AND checkpoint.namespace <> '${RADAR_MODEL_BUDGET_NAMESPACE}'
            AND (checkpoint.namespace <> '${RADAR_JOB_RECOVERY_NAMESPACE}' OR checkpoint.status <> 'completed')
        )
      ${lock ? "ORDER BY updated_at, candidate_key LIMIT 1000 FOR UPDATE OF candidate SKIP LOCKED" : ""}
    )
    ${tailSql}
  `;
}

function usCandidateTargetSql(tailSql = "") {
  return `
    WITH target AS (
      SELECT id
      FROM wiki_us_company_radar_candidates
      WHERE updated_at < $1::timestamptz
        AND COALESCE(data->>'ingestStatus', '') NOT IN ('queued', 'running')
        AND COALESCE(data->>'enrichmentStatus', '') <> 'running'
        AND (
          status IN ('published_new', 'linked_existing', 'archived_low_confidence', 'archived_china_company', 'archived_deleted', 'failed')
          OR COALESCE(data->>'ingestStatus', '') IN ('completed', 'failed')
          OR COALESCE(data->>'enrichmentStatus', '') = 'failed'
          OR COALESCE(data->>'publishedEntryId', '') <> ''
          OR COALESCE(data->>'publishedUsCompanyId', '') <> ''
          OR COALESCE(data->>'linkedEntryId', '') <> ''
        )
    )
    ${tailSql}
  `;
}

function runTargetSql(tableName = "", idColumn = "", dateColumn = "", tailSql = "") {
  const safe = safeRunTable(tableName, idColumn, dateColumn);
  return `
    WITH ranked AS (
      SELECT ${safe.idColumn}, row_number() OVER (ORDER BY sort_order, ${safe.dateColumn} DESC NULLS LAST, ${safe.idColumn}) AS row_no
      FROM ${safe.tableName}
    ),
    target AS (
      SELECT ${safe.idColumn}
      FROM ranked
      WHERE row_no > $1::int
    )
    ${tailSql}
  `;
}

function safeRunTable(tableName = "", idColumn = "", dateColumn = "") {
  const allowed = {
    wiki_financing_radar_runs: { idColumn: "run_key", dateColumn: "started_at" },
    wiki_us_company_radar_runs: { idColumn: "id", dateColumn: "started_at" }
  };
  const table = allowed[tableName];
  if (!table || table.idColumn !== idColumn || table.dateColumn !== dateColumn) {
    throw new Error("invalid radar run cleanup target");
  }
  return { tableName, idColumn, dateColumn };
}

module.exports = {
  createRadarRetentionCleanupStore
};
