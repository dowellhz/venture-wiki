const { createPostgresRunnableJobReader } = require("./jobs/postgres-runnable-job-reader.js");
const { createPostgresFactAuditQueueStore, factAuditRetentionSql } = require("./quality/postgres-fact-audit-queue-store.js");
const { createPostgresRemediationQueueStore, remediationRetentionSql } = require("./quality/postgres-remediation-queue-store.js");
const { createPostgresClassificationHistoryStore } = require("./company/postgres-classification-history-store.js");
const { tryLockClassificationCleanup, classificationRetentionParams, classificationRetentionSql } = require("./company/postgres-classification-retention.js");
const { createPostgresClassificationQueueStore } = require("./company/postgres-classification-queue-store.js");
const { createPostgresClassificationRetryStore } = require("./company/postgres-classification-retry-store.js");
const { recordRadarJobRecoveryWithClient, radarRecoveryRetentionSql } = require("./radar/postgres-radar-job-recovery-store.js");
const { buildJobCancellation } = require("../jobs/job-cancellation-command.js");
const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { withTransaction } = require("../../shared/unit-of-work.js");
const { createPostgresRadarScanClaimStore } = require("./radar/postgres-radar-scan-claim-store.js");
const { createPostgresRadarScanRetryStore } = require("./radar/postgres-radar-scan-retry-store.js");
const { createPostgresRadarScanArtifactStore } = require("./radar/postgres-radar-scan-artifact-store.js");
const { createPostgresRadarScanQueueStore } = require("./radar/postgres-radar-scan-queue-store.js");
const { BasePostgresStore } = require("./base-postgres-template.js");
const { createPostgresJobLeaseStore } = require("./jobs/postgres-job-lease-store.js");
const {
  finalizeJobWithClient,
  upsertJobWithClient,
  upsertLeasedJobWithClient
} = require("./jobs/postgres-job-write-repository.js");

function createPostgresJobStore({
  query,
  withClient,
  getPool,
  ensureSchema,
  dateOrNull = defaultDateOrNull
} = {}) {
  const classificationHistory = createPostgresClassificationHistoryStore({ withClient, mapJobRow: jobSummaryFromRow });
  const factAuditQueue = createPostgresFactAuditQueueStore({ withClient, mapJobRow: jobSummaryFromRow });
  const remediationQueue = createPostgresRemediationQueueStore({ withClient, mapJobRow: jobSummaryFromRow });
  const classificationQueue = createPostgresClassificationQueueStore({ withClient, mapJobRow: jobSummaryFromRow });
  const classificationRetries = createPostgresClassificationRetryStore({ withClient, mapJobRow: jobSummaryFromRow });
  const scanClaims = createPostgresRadarScanClaimStore({ withClient, ensureSchema, mapJobRow: jobSummaryFromRow });
  const scanRetries = createPostgresRadarScanRetryStore({ withClient, mapJobRow: jobSummaryFromRow });
  const scanArtifacts = createPostgresRadarScanArtifactStore({ withClient });
  const scanQueue = createPostgresRadarScanQueueStore({ withClient, ensureSchema, mapJobRow: jobSummaryFromRow });
  const baseStore = new BasePostgresStore({
    query,
    tableName: "wiki_jobs"
  });
  const { claimJob, requeueJob } = createPostgresJobLeaseStore({
    getPool,
    withClient,
    ensureSchema,
    mapJobRow: jobSummaryFromRow
  });
  async function readJobs() {
    const limit = readJobLimit();
    const result = await query("SELECT data FROM wiki_jobs ORDER BY updated_at DESC, id LIMIT $1", [limit]);
    const jobs = (result?.rows || []).map((row) => row.data).filter(Boolean);
    return jobs;
  }

  async function readJobSummaries(options = {}) {
    const clauses = [];
    const params = [];
    const statuses = normalizeStrings(options.statuses);
    const types = normalizeStrings(options.types);
    const ids = normalizeStrings(options.ids);
    if (statuses.length) {
      params.push(statuses);
      clauses.push(`status = ANY($${params.length}::text[])`);
    }
    if (types.length) {
      params.push(types);
      clauses.push(`job_type = ANY($${params.length}::text[])`);
    }
    if (ids.length) {
      params.push(ids);
      clauses.push(`id = ANY($${params.length}::text[])`);
    }
    if (options.radarOnly) clauses.push(radarJobSqlPredicate());
    if (options.manualOnly) clauses.push(`NOT ${radarJobSqlPredicate()}`);
    if (options.excludeRadarNotificationClaims) clauses.push(`NOT EXISTS (
      SELECT 1 FROM wiki_financing_radar_notify_claims notification_claim
      WHERE (notification_claim.job_id = wiki_jobs.id
        OR notification_claim.notify_key = 'job:' || wiki_jobs.id)
        AND notification_claim.status <> 'retryable'
    )`);
    const limit = normalizeSummaryLimit(options.limit);
    const orderBy = options.order === "oldest" ? "updated_at ASC, id" : "updated_at DESC, id";
    params.push(limit);
    const result = await query(`
      SELECT id, job_type, status, payload, checkpoint, progress, progress_events,
             result, error, started_at, updated_at, heartbeat_at, completed_at,
             shutdown_at, shutdown_reason, version, lease_id, lease_expires_at, outcome
      FROM wiki_jobs
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
      ORDER BY ${orderBy}
      LIMIT $${params.length}
    `, params);
    return (result?.rows || []).map(jobSummaryFromRow);
  }

  const { readRunnableJobs } = createPostgresRunnableJobReader({ query, mapJobRow: jobSummaryFromRow,
    normalizeStrings, normalizeLimit: normalizeSummaryLimit });

  async function readIngestJobSummaries(options = {}) {
    return readJobSummaries({
      ...options,
      types: ["ingest-materials"]
    });
  }

  async function cancelJobsByIds(jobIds = [], options = {}) {
    const ids = Array.from(new Set((jobIds || []).map((id) => String(id || "").trim()).filter(Boolean)));
    if (!ids.length) return { ok: true, changed: 0, cancelledIds: [] };
    const now = new Date().toISOString();
    const message = String(options.message || options.error || "任务已取消");
    const result = await withClient((client) => withTransaction(client, async (tx) => {
      const current = await tx.query(
        `SELECT id, job_type, status, version, lease_id, lease_expires_at, data
        FROM wiki_jobs WHERE id = ANY($1::text[])
        ORDER BY (job_type = 'wiki-lint-remediation'), id FOR UPDATE`,
        [ids]
      );
      const cancelledIds = [];
      for (const row of current.rows || []) {
        const job = { ...row.data, id: row.id, type: row.job_type || row.data?.type || "",
          status: row.status, version: row.version, leaseId: row.lease_id || "",
          leaseExpiresAt: row.lease_expires_at || "" };
        const cancellation = buildJobCancellation(job, {
          message, now, expectedStatuses: options.expectedStatuses
        });
        if (!cancellation.ok) continue;
        const cancelledJob = cancellation.getValue();
        if (options.recoveryAction) cancelledJob.checkpoint = {
          ...(job.checkpoint || {}), radarRecovery: { version: 1, action: options.recoveryAction }
        };
        const saved = await upsertJobWithClient(tx, cancelledJob, { expectedVersion: row.version, allowLeaseRevocation: true });
        if (saved?.rows?.some(item => item.id === job.id && item.status === "cancelled")) {
          if (options.recoveryAction) await recordRadarJobRecoveryWithClient(tx, job, {
            reason: message, action: options.recoveryAction, now
          });
          cancelledIds.push(job.id);
        }
      }
      return { ok: true, changed: cancelledIds.length, cancelledIds };
    }));
    return result || { ok: false, changed: 0, cancelledIds: [], error: "postgres unavailable" };
  }

  async function cleanupJobs(options = {}) {
    const normalized = normalizeCleanupOptions(options);
    const result = await withClient((client) => (
      withTransaction(client, async (tx) => {
        const classificationCleanup = await tryLockClassificationCleanup(tx);
        const staleJobs = normalized.staleRunningMs
          ? await failStaleRunningJobs(tx, normalized)
          : 0;
        const removed = await deleteTerminalJobs(tx, { ...normalized, classificationCleanup });
        return {
          ok: true,
          removedJobs: removed.length,
          staleJobs,
          resultRefs: removed.map((row) => row.result_ref).filter(Boolean)
        };
      })
    ));
    return result || { ok: false, removedJobs: 0, staleJobs: 0, resultRefs: [], error: "postgres unavailable" };
  }

  async function writeJobs(jobs = []) {
    const safeJobs = Array.isArray(jobs) ? jobs.slice(0, readJobLimit()) : [];
    const result = await withClient((client) => (
      withTransaction(client, async (tx) => {
        for (const job of safeJobs) {
          await upsertJobWithClient(tx, job, { expectedVersion: job.version });
        }
        return { jobs: safeJobs };
      })
    ));
    if (!result) return { jobs: safeJobs };
    return { jobs: safeJobs };
  }

  async function findJob(jobId) {
    const id = String(jobId || "").trim();
    if (!id) return null;
    return baseStore.readJsonById(id);
  }

  async function upsertJob(job = {}, options = {}) {
    if (!job?.id) return null;
    const pool = await getPool();
    if (!pool) return { ...job, conflict: true, code: "JOB_STORE_UNAVAILABLE" };
    await ensureSchema();
    const writeOptions = {
      dateOrNull,
      expectedVersion: job.version,
      allowFailedRetry: options.allowFailedRetry === true,
      leaseDurationMs: options.leaseDurationMs,
      persistenceKind: options.persistenceKind
    };
    const result = options.leaseDurationMs === undefined ? await upsertJobWithClient(pool, job, writeOptions)
      : await withClient(client => withTransaction(client, tx => upsertLeasedJobWithClient(tx, job, writeOptions)));
    if (result?.rows?.[0]) return jobSummaryFromRow(result.rows[0]);
    const current = await findJob(job.id);
    return { ...(current || job), conflict: true, code: "JOB_WRITE_CONFLICT" };
  }

  async function finalizeJob(job = {}) {
    if (!job?.id) return null;
    const pool = await getPool();
    if (!pool) return { ...job, conflict: true, code: "JOB_STORE_UNAVAILABLE" };
    await ensureSchema();
    const result = await finalizeJobWithClient(pool, job, { dateOrNull });
    if (result?.rows?.[0]) return jobSummaryFromRow(result.rows[0]);
    const current = await findJob(job.id);
    return { ...(current || job), conflict: true, code: "JOB_FINALIZE_CONFLICT" };
  }

  return {
    ...classificationHistory,
    readFactAuditTargets: factAuditQueue.readFactAuditTargets,
    enqueueFactAuditJob: factAuditQueue.enqueueFactAuditJob,
    enqueueRemediationJob: remediationQueue.enqueueRemediationJob,
    enqueueClassificationJob: classificationQueue.enqueueClassificationJob,
    enqueueClassificationRetry: classificationRetries.enqueueClassificationRetry,
    claimRadarScanJob: scanClaims.claimRadarScanJob,
    deferRadarScanJob: scanRetries.deferRadarScanJob,
    saveRadarScanArtifact: scanArtifacts.saveRadarScanArtifact,
    enqueueRadarScanJob: scanQueue.enqueueRadarScanJob,
    readJobs,
    readJobSummaries,
    readRunnableJobs,
    readIngestJobSummaries,
    cancelJobsByIds,
    cleanupJobs,
    writeJobs,
    findJob,
    upsertJob,
    finalizeJob,
    claimJob,
    requeueJob
  };
}

async function failStaleRunningJobs(client, options) {
  const error = "任务长时间无心跳，已自动终止。";
  const result = await client.query(`
    WITH cleanup_clock AS MATERIALIZED (
      SELECT clock_timestamp() AS observed_at
    ), stale_jobs AS MATERIALIZED (
      SELECT job.id
      FROM wiki_jobs job CROSS JOIN cleanup_clock
      WHERE job.status = 'running'
        AND job.job_type <> 'financing-radar-scan'
        AND COALESCE(job.heartbeat_at, job.updated_at, job.shutdown_at, job.started_at)
          < cleanup_clock.observed_at - ($2::bigint * interval '1 millisecond')
        AND (job.lease_expires_at IS NULL OR job.lease_expires_at < cleanup_clock.observed_at)
      FOR UPDATE OF job SKIP LOCKED
    )
    UPDATE wiki_jobs
    SET status = 'failed',
        version = version + 1,
        error = $1::text,
        completed_at = cleanup_clock.observed_at,
        updated_at = cleanup_clock.observed_at,
        heartbeat_at = COALESCE(heartbeat_at, updated_at, cleanup_clock.observed_at),
        outcome = 'execution_failed',
        lease_id = '',
        lease_expires_at = NULL,
        progress = jsonb_build_object(
          'stage', COALESCE(progress->>'stage', 'failed'),
          'status', 'failed',
          'message', $1::text,
          'updatedAt', to_jsonb(cleanup_clock.observed_at::text)
        ),
        data = jsonb_set(
          jsonb_set(
            jsonb_set(
              jsonb_set(
                jsonb_set(data, '{status}', to_jsonb('failed'::text), true),
                '{error}', to_jsonb($1::text), true
              ),
              '{completedAt}', to_jsonb(cleanup_clock.observed_at::text), true
            ),
            '{updatedAt}', to_jsonb(cleanup_clock.observed_at::text), true
          ),
          '{heartbeatAt}', to_jsonb(COALESCE(data->>'heartbeatAt', data->>'updatedAt', cleanup_clock.observed_at::text)), true
        ) || jsonb_build_object(
          'version', version + 1,
          'outcome', 'execution_failed',
          'leaseId', '',
          'leaseExpiresAt', ''
        ) || CASE WHEN lease_id <> '' AND NOT (COALESCE(data, '{}'::jsonb) ? 'terminalExecution')
          THEN jsonb_build_object('terminalExecution', jsonb_build_object(
            'version', 1,
            'jobId', id,
            'leaseId', lease_id,
            'leaseExpiresAt', COALESCE(lease_expires_at::text, ''),
            'terminalStatus', 'failed',
            'recordedAt', cleanup_clock.observed_at::text
          )) ELSE '{}'::jsonb END
    FROM cleanup_clock
    WHERE wiki_jobs.id IN (SELECT id FROM stale_jobs)
  `, [error, options.staleRunningMs]);
  return Number(result?.rowCount || 0);
}

async function deleteTerminalJobs(client, options) {
  const cutoff = new Date(options.now.getTime() - options.maxAgeMs).toISOString();
  const result = await client.query(`
    WITH terminal_jobs AS (
      SELECT
        id,
        version,
        status,
        (
          status = 'failed'
          AND job_type = 'ingest-materials'
          AND payload->>'entryType' = '行业'
        ) AS protected_industry_failure,
        ROW_NUMBER() OVER (
          PARTITION BY (
            status = 'failed'
            AND job_type = 'ingest-materials'
            AND payload->>'entryType' = '行业'
          )
          ORDER BY COALESCE(completed_at, updated_at, started_at) DESC NULLS LAST, id
        ) AS retention_rank,
        COALESCE(completed_at, updated_at, started_at) AS terminal_at
      FROM wiki_jobs
      WHERE status IN ('completed', 'failed', 'cancelled')
        AND ${radarRecoveryRetentionSql()}
        AND ${classificationRetentionSql()}
        AND ${factAuditRetentionSql()}
        AND ${remediationRetentionSql()}
    ),
    removed AS (
      DELETE FROM wiki_jobs
      USING terminal_jobs
      WHERE wiki_jobs.id = terminal_jobs.id
        AND wiki_jobs.version = terminal_jobs.version
        AND wiki_jobs.status = terminal_jobs.status
        AND wiki_jobs.status IN ('completed', 'failed', 'cancelled')
        AND (
          terminal_jobs.terminal_at < $1::timestamptz
          OR (
            terminal_jobs.protected_industry_failure
            AND terminal_jobs.retention_rank > $3::int
          )
          OR (
            NOT terminal_jobs.protected_industry_failure
            AND terminal_jobs.retention_rank > $2::int
          )
        )
      RETURNING wiki_jobs.result->>'resultRef' AS result_ref
    )
    SELECT result_ref FROM removed
  `, [cutoff, options.maxCompleted, options.protectedIndustryFailures, ...classificationRetentionParams(options), options.classificationCleanup]);
  return result?.rows || [];
}

function radarJobSqlPredicate() {
  return "(payload->>'uploader' = '融资雷达后台' OR payload->>'channel' = '融资雷达' OR id LIKE 'job_financing_radar_%')";
}

function jobSummaryFromRow(row = {}) {
  return {
    id: row.id || "",
    type: row.job_type || "",
    status: row.status || "",
    payload: row.payload || {},
    checkpoint: row.checkpoint || null,
    result: row.result || {},
    progress: row.progress || {},
    progressEvents: Array.isArray(row.progress_events) ? row.progress_events : [],
    error: row.error || "",
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : "",
    heartbeatAt: row.heartbeat_at ? new Date(row.heartbeat_at).toISOString() : "",
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : "",
    shutdownAt: row.shutdown_at ? new Date(row.shutdown_at).toISOString() : "",
    shutdownReason: row.shutdown_reason || "",
    version: Number(row.version || 0),
    leaseId: row.lease_id || "",
    leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at).toISOString() : "",
    outcome: row.outcome || ""
  };
}

function normalizeStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)));
}

function normalizeSummaryLimit(value) {
  const parsed = Number(value || 200);
  if (!Number.isFinite(parsed) || parsed < 1) return 200;
  return Math.min(Math.floor(parsed), 500);
}

function normalizeCleanupOptions(options = {}) {
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  return {
    now: new Date(nowMs),
    classificationRecoveryRetentionMs: options.classificationRecoveryRetentionMs,
    maxAgeMs: normalizePositiveNumber(options.maxAgeMs, 7 * 24 * 60 * 60 * 1000),
    maxCompleted: normalizeNonNegativeNumber(options.maxCompleted, 80),
    protectedIndustryFailures: normalizeNonNegativeNumber(options.protectedIndustryFailures, 20),
    staleRunningMs: normalizeOptionalPositiveNumber(options.staleRunningMs)
  };
}

function normalizePositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function normalizeOptionalPositiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function normalizeNonNegativeNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
}

function readJobLimit() {
  const value = Number(getRuntimeEnvValue("WIKI_JOBS_READ_LIMIT") || 1000);
  if (!Number.isFinite(value) || value < 200) return 1000;
  return Math.min(Math.floor(value), 5000);
}

function defaultDateOrNull(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

module.exports = { createPostgresJobStore, upsertJobWithClient, finalizeJobWithClient };
