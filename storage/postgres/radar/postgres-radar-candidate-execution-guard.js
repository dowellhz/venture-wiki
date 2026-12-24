"use strict";

const { Result } = require("../../../shared/result.js");
const { FAILED_CANDIDATE_WORK_PURPOSES } = require("../../../shared/radar-candidate-work-policy.js");

async function lockRadarCandidateExecution(tx, work = {}) {
  if (!work.candidateKey || !work.leaseId || !Number.isSafeInteger(work.version) || work.version < 1) return lost();
  const result = await tx.query(`WITH candidate_execution_owner AS MATERIALIZED (
    SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1 FOR UPDATE
  ) SELECT * FROM candidate_execution_owner
    WHERE version=$2::bigint AND lease_id=$3 AND lease_expires_at > clock_timestamp()
      AND workflow_outcome NOT IN ('published', 'archived')
      AND (workflow_outcome <> 'failed' OR work_checkpoint->>'purpose'=ANY($4::text[]))
      AND (NOT COALESCE(work_checkpoint->>'purpose'=ANY($4::text[]), false) OR COALESCE(data->>'autoIngestJobId', '')=''
        OR EXISTS (SELECT 1 FROM wiki_jobs WHERE id=candidate_execution_owner.data->>'autoIngestJobId'
          AND status IN ('completed', 'failed', 'cancelled')))`,
  [work.candidateKey, work.version, work.leaseId, FAILED_CANDIDATE_WORK_PURPOSES]);
  return result.rows?.length ? Result.ok({ row: result.rows[0] }) : lost();
}

function lost() {
  return Result.fail("候选执行租约已失效，停止候选执行写入", { code: "RADAR_CANDIDATE_LEASE_LOST", retryable: false });
}

module.exports = { lockRadarCandidateExecution };
