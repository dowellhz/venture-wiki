"use strict";

const { Result } = require("../../../shared/result.js");

async function lockJobExecutionWithClient(client, executionLease) {
  if (!executionLease) return Result.ok({ owned: true, fenced: false });
  if (!executionLease.jobId || !executionLease.leaseId) {
    return Result.fail("任务执行凭据不完整", { code: "JOB_EXECUTION_LEASE_LOST", owned: false });
  }
  const result = await client.query(`WITH execution_owner AS MATERIALIZED (
    SELECT id, lease_id, status, lease_expires_at FROM wiki_jobs WHERE id=$1 FOR UPDATE
  ) SELECT id FROM execution_owner
    WHERE lease_id=$2 AND status='running' AND lease_expires_at > clock_timestamp()`, [executionLease.jobId, executionLease.leaseId]);
  return result.rows?.length ? Result.ok({ owned: true, fenced: true })
    : Result.fail("任务已取消、租约到期或已被新的执行者接管", { code: "JOB_EXECUTION_LEASE_LOST", owned: false });
}

module.exports = { lockJobExecutionWithClient };
