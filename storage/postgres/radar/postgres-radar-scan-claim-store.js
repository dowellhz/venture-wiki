"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresRadarScanClaimStore({ withClient, ensureSchema, mapJobRow }) {
  async function claimRadarScanJob({ leaseId, leaseDurationMs, decideExecution } = {}) {
    if (!leaseId || !Number.isSafeInteger(leaseDurationMs) || leaseDurationMs <= 0 || typeof decideExecution !== "function") {
      return Result.fail("扫描领取参数无效", { code: "RADAR_SCAN_CLAIM_INVALID" });
    }
    await ensureSchema?.();
    return withClient(client => withTransaction(client, async tx => {
      const selected = await tx.query(`SELECT * FROM wiki_jobs
        WHERE job_type='financing-radar-scan' AND status IN ('queued', 'running')
          AND (status='queued' OR lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp())
          AND (status='running' OR NOT (COALESCE(checkpoint, '{}'::jsonb) ? 'scanRetry')
            OR COALESCE(jsonb_typeof(checkpoint->'scanRetry'), '') <> 'object'
            OR COALESCE(checkpoint->'scanRetry'->>'nextAttemptAt', '')
              !~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?Z$'
            OR CASE WHEN COALESCE(checkpoint->'scanRetry'->>'nextAttemptAt', '')
                ~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?Z$'
              THEN (checkpoint->'scanRetry'->>'nextAttemptAt')::timestamptz <= clock_timestamp()
              ELSE FALSE END)
        ORDER BY updated_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
      if (!selected.rows?.length) return Result.ok({ claimed: false });
      const row = selected.rows[0];
      const at = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).toISOString();
      const decision = decideExecution(mapJobRow(row), at);
      if (!decision?.ok || typeof decision.allowed !== "boolean" || !decision.execution) throw new Error("扫描领取策略未确认");
      const status = decision.allowed ? "running" : "failed";
      const checkpoint = { ...(row.checkpoint || {}), scanExecution: decision.execution };
      const progress = { ...(row.progress || {}), stage: decision.allowed ? "scan-running" : "scan-recovery-exhausted",
        status, message: decision.allowed ? "扫描已领取，将复用已有阶段产物。" : decision.error, updatedAt: at };
      const updated = await tx.query(`UPDATE wiki_jobs SET
        status=$2, checkpoint=$3::jsonb, progress=$4::jsonb, error=$5,
        lease_id=$6, lease_expires_at=CASE WHEN $2='running' THEN $7::timestamptz + $8::bigint * interval '1 millisecond' ELSE NULL END,
        started_at=COALESCE(started_at, $7::timestamptz), updated_at=$7, heartbeat_at=$7,
        completed_at=CASE WHEN $2='failed' THEN $7::timestamptz ELSE NULL END,
        shutdown_at=NULL, shutdown_reason='', outcome=$9, version=version+1,
        data=COALESCE(data, '{}'::jsonb) || jsonb_build_object('status', $2::text, 'checkpoint', $3::jsonb,
          'progress', $4::jsonb, 'error', $5::text, 'leaseId', $6::text, 'version', version+1,
          'leaseExpiresAt', CASE WHEN $2='running' THEN ($7::timestamptz + $8::bigint * interval '1 millisecond')::text ELSE '' END,
          'startedAt', COALESCE(started_at, $7::timestamptz)::text, 'updatedAt', $7::text, 'heartbeatAt', $7::text,
          'completedAt', CASE WHEN $2='failed' THEN $7::text ELSE '' END, 'shutdownAt', '', 'shutdownReason', '', 'outcome', $9::text)
        WHERE id=$1 RETURNING *`, [row.id, status, JSON.stringify(checkpoint), JSON.stringify(progress), decision.error || "",
        decision.allowed ? leaseId : "", at, leaseDurationMs, decision.allowed ? "" : "scan_recovery_exhausted"]);
      return Result.ok({ claimed: decision.allowed, exhausted: !decision.allowed, job: mapJobRow(updated.rows[0]) });
    }));
  }
  return { claimRadarScanJob };
}
module.exports = { createPostgresRadarScanClaimStore };
