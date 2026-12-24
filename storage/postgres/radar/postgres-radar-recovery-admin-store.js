"use strict";

const { Result } = require("../../../shared/result.js");
const { NAMESPACE } = require("./postgres-radar-job-recovery-store.js");

function createPostgresRadarRecoveryAdminStore({ query }) {
  async function readRadarRecoveryStatus({ limit = 20 } = {}) {
    const [counts, records] = await Promise.all([
      query(`SELECT status, COUNT(*)::int AS count,
        MIN(created_at) AS oldest_at FROM wiki_pipeline_stage_checkpoints
        WHERE namespace=$1 GROUP BY status`, [NAMESPACE]),
      query(`SELECT recovery.task_id AS "taskId", recovery.status, recovery.revision,
        recovery.created_at AS "createdAt", recovery.updated_at AS "updatedAt",
        recovery.data->>'candidateKey' AS "candidateKey", candidate.company_name AS "companyName",
        recovery.data->>'jobId' AS "jobId", recovery.data->>'reason' AS reason,
        recovery.data->>'error' AS error, recovery.data->>'nextActionAt' AS "nextActionAt",
        COALESCE((recovery.data->>'attempts')::int, 0) AS attempts,
        COALESCE((recovery.data->>'totalAttempts')::int, (recovery.data->>'attempts')::int, 0) AS "totalAttempts"
        FROM wiki_pipeline_stage_checkpoints recovery
        LEFT JOIN wiki_financing_radar_candidates candidate ON candidate.candidate_key=recovery.owner_id
        WHERE recovery.namespace=$1 AND recovery.status IN ('waiting', 'pending')
        ORDER BY CASE WHEN recovery.status='waiting' THEN 0 ELSE 1 END, recovery.created_at, recovery.task_id
        LIMIT $2`, [NAMESPACE, Math.min(100, Math.max(1, Number(limit) || 20))])
    ]);
    return { available: true, counts: counts?.rows || [], records: records?.rows || [] };
  }

  async function retryRadarJobRecovery({ taskId, expectedRevision, actor = "融资雷达管理" }) {
    const result = await query(`UPDATE wiki_pipeline_stage_checkpoints
      SET status='pending', revision=revision+1, updated_at=now(), expires_at=NULL,
        data=data || jsonb_build_object('status', 'pending', 'attempts', 0,
          'totalAttempts', COALESCE((data->>'totalAttempts')::int, (data->>'attempts')::int, 0),
          'manualRetryCount', COALESCE((data->>'manualRetryCount')::int, 0)+1,
          'lastRetryActor', $4::text, 'lastRetryAt', now()::text,
          'nextActionAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      WHERE task_id=$1 AND namespace=$2 AND status='waiting' AND revision=$3::bigint
      RETURNING task_id
    `, [taskId, NAMESPACE, expectedRevision, actor]);
    return result?.rows?.length ? Result.ok({ changed: 1 })
      : Result.fail("恢复记录已变化或不在等待状态，请刷新后查看", { code: "RECOVERY_CONFLICT" });
  }

  return { readRadarRecoveryStatus, retryRadarJobRecovery };
}

module.exports = { createPostgresRadarRecoveryAdminStore };
