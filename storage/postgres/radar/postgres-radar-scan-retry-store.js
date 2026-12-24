"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");

function createPostgresRadarScanRetryStore({ withClient, mapJobRow }) {
  async function deferRadarScanJob(execution, failure, { decideRetry } = {}) {
    if (!execution?.jobId || !execution?.leaseId || typeof decideRetry !== "function") return conflict();
    return withClient(client => withTransaction(client, async tx => {
      const owned = await lockJobExecutionWithClient(tx, execution);
      if (!owned.ok) return owned;
      const found = await tx.query("SELECT * FROM wiki_jobs WHERE id=$1 AND job_type='financing-radar-scan'", [execution.jobId]);
      if (!found.rows?.length) return conflict();
      const job = mapJobRow(found.rows[0]);
      const at = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).toISOString();
      const decision = decideRetry(job, at, failure);
      if (!decision?.ok || typeof decision.allowed !== "boolean") return conflict();
      if (!decision.allowed) return Result.ok({ deferred: false, stopReason: decision.reason || "" });
      if (!decision.retry?.nextAttemptAt) return conflict();
      const checkpoint = { ...(job.checkpoint || {}), scanRetry: decision.retry };
      const progress = { stage: "scan-retry-waiting", status: "queued", updatedAt: at,
        message: "扫描暂时失败，保留已完成阶段，等待有界续跑。", nextAttemptAt: decision.retry.nextAttemptAt };
      const updated = await tx.query(`UPDATE wiki_jobs SET status='queued', checkpoint=$3::jsonb, progress=$4::jsonb,
        result=$5::jsonb, error=$6, outcome='retry_waiting', lease_id='', lease_expires_at=NULL,
        completed_at=NULL, updated_at=$7::timestamptz, version=version+1,
        data=COALESCE(data, '{}'::jsonb) || jsonb_build_object('status', 'queued', 'checkpoint', $3::jsonb,
          'progress', $4::jsonb, 'result', $5::jsonb, 'error', $6::text, 'outcome', 'retry_waiting',
          'leaseId', '', 'leaseExpiresAt', '', 'completedAt', '', 'updatedAt', $7::text, 'version', version+1)
        WHERE id=$1 AND status='running' AND lease_id=$2 AND lease_expires_at > clock_timestamp() RETURNING *`,
      [execution.jobId, execution.leaseId, JSON.stringify(checkpoint), JSON.stringify(progress),
        JSON.stringify(failure.result || job.result || null), failure.error || "", at]);
      return updated.rows?.length ? Result.ok({ deferred: true, job: mapJobRow(updated.rows[0]) }) : conflict();
    }));
  }
  return { deferRadarScanJob };
}
function conflict() { return Result.fail("扫描等待写入未确认或执行所有权已失效", { code: "RADAR_SCAN_DEFER_UNCONFIRMED" }); }
module.exports = { createPostgresRadarScanRetryStore };
