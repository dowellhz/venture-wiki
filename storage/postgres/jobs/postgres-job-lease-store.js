"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { checkRemediationExecutionChain } = require("../quality/postgres-remediation-execution-guard.js");
const { isDeepStrictEqual } = require("node:util");

function createPostgresJobLeaseStore({
  getPool,
  withClient,
  ensureSchema,
  mapJobRow
} = {}) {
  async function claimJob(jobId, options = {}) {
    const id = String(jobId || "").trim();
    if (!id) return null;
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const leaseId = String(options.leaseId || "").trim();
    const leaseDurationMs = Number(options.leaseDurationMs ?? 15 * 60 * 1000);
    if (!leaseId || !Number.isSafeInteger(leaseDurationMs) || leaseDurationMs <= 0) return null;
    const expectedVersion = options.expectedVersion === undefined ? null : Number(options.expectedVersion);
    const expectedType = String(options.expectedType || "").trim();
    const hasExpectedPayload = Object.hasOwn(options, "expectedPayload");
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const current = (await tx.query("SELECT id,job_type,status,payload,version FROM wiki_jobs WHERE id=$1 FOR UPDATE", [id])).rows?.[0];
      if (!current || !["queued", "running"].includes(current.status)
        || (expectedVersion !== null && Number(current.version) !== expectedVersion)
        || (expectedType && current.job_type !== expectedType)
        || (hasExpectedPayload && !isDeepStrictEqual(current.payload, options.expectedPayload))) return rollback(null);
      if (current.job_type === "wiki-lint-remediation") {
        const eligibility = await checkRemediationExecutionChain(tx, id, current.payload);
        if (eligibility.code === "REMEDIATION_NOT_DUE") return rollback(Result.ok({ deferred: true, jobId: id,
          reason: eligibility.code, notBefore: current.payload.notBefore }));
      }
      const result = await tx.query(`
        WITH lease_owner AS MATERIALIZED (
          SELECT id, status, version, lease_id, lease_expires_at, shutdown_at FROM wiki_jobs
          WHERE id=$1 AND job_type <> 'financing-radar-scan'
            AND ($5::text = '' OR job_type = $5::text)
            AND (NOT $6::boolean OR payload = $7::jsonb)
          FOR UPDATE
        ), lease_clock AS MATERIALIZED (
          SELECT *, clock_timestamp() AS observed_at FROM lease_owner
        )
        UPDATE wiki_jobs
        SET status = 'running',
            version = version + 1,
            lease_id = $2,
            lease_expires_at = (SELECT observed_at FROM lease_clock) + $3::bigint * interval '1 millisecond',
            heartbeat_at = (SELECT observed_at FROM lease_clock),
            updated_at = (SELECT observed_at FROM lease_clock),
            shutdown_at = NULL,
            shutdown_reason = '',
            error = '',
            completed_at = NULL,
            outcome = '',
            data = COALESCE(data, '{}'::jsonb) || jsonb_build_object(
              'status', 'running', 'version', version + 1, 'leaseId', $2::text,
              'leaseExpiresAt', to_jsonb(((SELECT observed_at FROM lease_clock) + $3::bigint * interval '1 millisecond')::text), 'heartbeatAt', to_jsonb((SELECT observed_at FROM lease_clock)::text),
              'updatedAt', to_jsonb((SELECT observed_at FROM lease_clock)::text), 'shutdownAt', '', 'shutdownReason', '', 'outcome', ''
            )
        WHERE id IN (SELECT id FROM lease_clock WHERE status IN ('queued', 'running')
          AND ($4::bigint IS NULL OR version = $4::bigint)
          AND (
            status = 'queued'
            OR lease_id = ''
            OR lease_expires_at IS NULL
            OR lease_expires_at <= observed_at
            OR shutdown_at IS NOT NULL
          ) AND lease_id <> $2)
        RETURNING id, job_type, status, payload, checkpoint, progress, progress_events,
                  result, error, started_at, updated_at, heartbeat_at, completed_at,
                  shutdown_at, shutdown_reason, version, lease_id, lease_expires_at, outcome
      `, [id, leaseId, leaseDurationMs, expectedVersion, expectedType, hasExpectedPayload,
        JSON.stringify(hasExpectedPayload ? options.expectedPayload : null)]);
      return result?.rows?.[0] ? mapJobRow(result.rows[0]) : null;
    }));
  }

  async function requeueJob(jobId, options = {}) {
    const id = String(jobId || "").trim();
    if (!id) return null;
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const expectedVersion = options.expectedVersion === undefined ? null : Number(options.expectedVersion);
    const expectedType = String(options.expectedType || "").trim();
    const hasExpectedPayload = Object.hasOwn(options, "expectedPayload");
    const reason = String(options.shutdownReason || "deferred-by-priority");
    const result = await pool.query(`
      WITH lease_owner AS MATERIALIZED (
        SELECT id, status, version, lease_id, lease_expires_at, shutdown_at FROM wiki_jobs
        WHERE id=$1 AND job_type <> 'financing-radar-scan'
          AND ($4::text = '' OR job_type = $4::text)
          AND (NOT $5::boolean OR payload = $6::jsonb)
        FOR UPDATE
      ), lease_clock AS MATERIALIZED (
        SELECT *, clock_timestamp() AS observed_at FROM lease_owner
      )
      UPDATE wiki_jobs
      SET status = 'queued',
          version = version + 1,
          lease_id = '',
          lease_expires_at = NULL,
          updated_at = (SELECT observed_at FROM lease_clock),
          shutdown_at = (SELECT observed_at FROM lease_clock),
          shutdown_reason = $2,
          outcome = '',
          progress = COALESCE(progress, '{}'::jsonb) || jsonb_build_object(
            'stage', 'queued', 'status', 'queued',
            'message', '任务已回到后台队列，等待 worker 执行。',
            'updatedAt', to_jsonb((SELECT observed_at FROM lease_clock)::text)
          ),
          progress_events = (
            COALESCE(progress_events, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'stage', 'queued', 'status', 'queued',
              'message', '任务已回到后台队列，等待 worker 执行。',
              'updatedAt', to_jsonb((SELECT observed_at FROM lease_clock)::text)
            ))
          ),
          data = COALESCE(data, '{}'::jsonb) || jsonb_build_object(
            'status', 'queued', 'version', version + 1, 'leaseId', '', 'leaseExpiresAt', '',
            'updatedAt', to_jsonb((SELECT observed_at FROM lease_clock)::text), 'shutdownAt', to_jsonb((SELECT observed_at FROM lease_clock)::text),
            'shutdownReason', $2::text, 'outcome', ''
          )
      WHERE id IN (SELECT id FROM lease_clock WHERE status = 'running'
        AND ($3::bigint IS NULL OR version = $3::bigint)
        AND (lease_id = '' OR lease_expires_at IS NULL OR lease_expires_at <= observed_at OR shutdown_at IS NOT NULL))
      RETURNING id, job_type, status, payload, checkpoint, progress, progress_events,
                result, error, started_at, updated_at, heartbeat_at, completed_at,
                shutdown_at, shutdown_reason, version, lease_id, lease_expires_at, outcome
    `, [id, reason, expectedVersion, expectedType, hasExpectedPayload,
      JSON.stringify(hasExpectedPayload ? options.expectedPayload : null)]);
    return result?.rows?.[0] ? mapJobRow(result.rows[0]) : null;
  }

  return { claimJob, requeueJob };
}

module.exports = { createPostgresJobLeaseStore };
