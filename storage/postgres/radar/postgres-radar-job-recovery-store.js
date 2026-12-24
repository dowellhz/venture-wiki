"use strict";

const { withTransaction } = require("../../../shared/unit-of-work.js");
const { Result } = require("../../../shared/result.js");

const { RADAR_JOB_RECOVERY_NAMESPACE: NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");

async function recordRadarJobRecoveryWithClient(client, job, { reason, action, now }) {
  const candidates = await client.query(`
    SELECT candidate_key FROM wiki_financing_radar_candidates
    WHERE data->>'autoIngestJobId' = $1
  `, [job.id]);
  for (const row of candidates.rows || []) {
    const taskId = `${NAMESPACE}:${JSON.stringify([job.id, row.candidate_key])}`;
    const data = {
      taskId, candidateKey: row.candidate_key, jobId: job.id, attemptId: job.id,
      action, reason, designVersion: 1, status: "pending", attempts: 0,
      createdAt: now, nextActionAt: now, checkpoint: job.checkpoint || null,
      result: job.result || null
    };
    await client.query(`
      INSERT INTO wiki_pipeline_stage_checkpoints
        (task_id, namespace, owner_type, owner_id, status, design_version, data)
      VALUES ($1, $2, 'radar_candidate', $3, 'pending', '1', $4::jsonb)
      ON CONFLICT (task_id) DO NOTHING
    `, [taskId, NAMESPACE, row.candidate_key, JSON.stringify(data)]);
  }
}

function createPostgresRadarJobRecoveryStore({ query, withClient }) {
  async function backfillRadarJobRecoveries({ limit = 50 } = {}) {
    return withClient(client => withTransaction(client, async tx => {
      const jobs = await tx.query(`SELECT job.id, job.data, job.checkpoint, job.result
        FROM wiki_jobs job WHERE job.status='cancelled' AND EXISTS (
          SELECT 1 FROM wiki_financing_radar_candidates candidate
          WHERE candidate.data->>'autoIngestJobId'=job.id
            AND (job.checkpoint ? 'radarRecovery' OR candidate.data->>'autoIngestFailureCategory'='queue-stalled')
            AND NOT EXISTS (SELECT 1 FROM wiki_pipeline_stage_checkpoints recovery
              WHERE recovery.namespace=$1 AND recovery.owner_id=candidate.candidate_key
                AND recovery.data->>'jobId'=job.id)
        ) ORDER BY job.id LIMIT $2 FOR UPDATE OF job SKIP LOCKED`,
      [NAMESPACE, Math.min(100, Math.max(1, Number(limit) || 50))]);
      for (const row of jobs.rows || []) {
        const job = { ...row.data, id: row.id, checkpoint: row.checkpoint, result: row.result };
        const action = row.checkpoint?.radarRecovery?.action || "queue-stalled";
        await recordRadarJobRecoveryWithClient(tx, job, {
          action, reason: job.error || "补回已取消排队任务的恢复记录", now: new Date().toISOString()
        });
        const checkpoint = { ...(row.checkpoint || {}), radarRecovery: { version: 1, action } };
        await tx.query(`UPDATE wiki_jobs SET checkpoint=$2::jsonb,
          data=data || jsonb_build_object('checkpoint', $2::jsonb, 'version', version+1), version=version+1
          WHERE id=$1`, [row.id, JSON.stringify(checkpoint)]);
      }
      return Result.ok({ backfilledJobs: jobs.rows?.length || 0 });
    }));
  }

  async function readRadarJobRecoveries({ limit = 50 } = {}) {
    const result = await query(`
      SELECT recovery.data AS recovery, candidate.data AS candidate, candidate.version
      FROM wiki_pipeline_stage_checkpoints recovery
      LEFT JOIN wiki_financing_radar_candidates candidate ON candidate.candidate_key = recovery.owner_id
      WHERE recovery.namespace = $1 AND recovery.status = 'pending'
        AND COALESCE(recovery.data->>'nextActionAt', '') <= to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ORDER BY recovery.created_at, recovery.task_id LIMIT $2
    `, [NAMESPACE, Math.min(200, Math.max(1, Number(limit) || 50))]);
    return result?.rows || [];
  }

  async function commitRadarJobRecovery(item, patch) {
    return withClient(client => withTransaction(client, async tx => {
      const locked = await tx.query(`SELECT status FROM wiki_pipeline_stage_checkpoints
        WHERE task_id = $1 AND namespace = $2 FOR UPDATE`, [item.recovery.taskId, NAMESPACE]);
      if (locked.rows?.[0]?.status !== "pending") return Result.ok({ applied: false, settled: true });
      const current = await tx.query(`SELECT data, version, lease_id, lease_expires_at
        FROM wiki_financing_radar_candidates WHERE candidate_key = $1 FOR UPDATE`, [item.recovery.candidateKey]);
      const row = current.rows?.[0];
      const candidate = row?.data;
      const superseded = !candidate || candidate.autoIngestJobId !== item.recovery.jobId
        || Boolean(candidate.autoIngestEntryId) || candidate.autoIngestStatus === "succeeded"
        || ["published", "archived"].includes(candidate.workflow?.outcome);
      if (!superseded) {
        if (!patch) return Result.fail("Candidate changed after recovery decision", { conflict: true });
        const saved = await tx.query(`
          UPDATE wiki_financing_radar_candidates SET
            version = version + 1, data = data || $2::jsonb,
            auto_ingest_status = $2::jsonb->>'autoIngestStatus',
            workflow_stage = $2::jsonb #>> '{workflow,stage}',
            workflow_outcome = $2::jsonb #>> '{workflow,outcome}',
            blocking_code = COALESCE($2::jsonb #>> '{workflow,blockingCode}', ''),
            next_action = COALESCE($2::jsonb #>> '{workflow,nextAction}', ''),
            next_action_at = NULLIF($2::jsonb #>> '{workflow,nextActionAt}', '')::timestamptz,
            updated_at = now()
          WHERE candidate_key = $1 AND version = $3 AND data = $4::jsonb
            AND data->>'autoIngestJobId' = $5
            AND (lease_id = '' OR lease_expires_at IS NULL OR lease_expires_at <= now())
          RETURNING candidate_key
        `, [item.recovery.candidateKey, JSON.stringify(patch), item.version,
          JSON.stringify(item.candidate), item.recovery.jobId]);
        if (!saved.rows?.length) return Result.fail("Candidate changed or leased", { conflict: true });
      }
      await tx.query(`UPDATE wiki_pipeline_stage_checkpoints
        SET status = 'completed', revision = revision + 1, updated_at = now(), expires_at = now() + interval '30 days',
          data = data || jsonb_build_object('status', 'completed', 'superseded', $2::boolean)
        WHERE task_id = $1`, [item.recovery.taskId, superseded]);
      return Result.ok({ applied: !superseded, settled: true });
    }));
  }

  async function deferRadarJobRecovery(taskId, error) {
    await query(`UPDATE wiki_pipeline_stage_checkpoints SET
      status = CASE WHEN COALESCE((data->>'attempts')::int, 0) + 1 >= 8 THEN 'waiting' ELSE 'pending' END,
      updated_at = now(), revision = revision + 1, data = data || jsonb_build_object(
        'attempts', COALESCE((data->>'attempts')::int, 0) + 1,
        'totalAttempts', COALESCE((data->>'totalAttempts')::int, (data->>'attempts')::int, 0) + 1,
        'status', CASE WHEN COALESCE((data->>'attempts')::int, 0) + 1 >= 8 THEN 'waiting' ELSE 'pending' END,
        'error', $2::text,
        'nextActionAt', to_char((now() + interval '5 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      WHERE task_id = $1 AND namespace = $3 AND status = 'pending'
    `, [taskId, String(error || "Recovery failed"), NAMESPACE]);
  }

  return { readRadarJobRecoveries, commitRadarJobRecovery, deferRadarJobRecovery, backfillRadarJobRecoveries };
}

function radarRecoveryRetentionSql() {
  return `NOT EXISTS (
    SELECT 1 FROM wiki_pipeline_stage_checkpoints recovery
    WHERE recovery.namespace = 'radar-job-recovery-v1' AND recovery.status <> 'completed'
      AND recovery.data->>'jobId' = wiki_jobs.id
  )`;
}

module.exports = { NAMESPACE, recordRadarJobRecoveryWithClient, createPostgresRadarJobRecoveryStore, radarRecoveryRetentionSql };
