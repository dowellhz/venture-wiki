"use strict";
const { Result } = require("../../../shared/result.js");
const { assertGenericCheckpointAccess, DEDICATED_CHECKPOINT_NAMESPACES, RADAR_MODEL_BUDGET_NAMESPACE
} = require("../../../shared/pipeline-checkpoint-contract.js");

// SQL literals originate only from the fixed internal namespace contract.
const genericOwnerSql = `namespace NOT IN (${DEDICATED_CHECKPOINT_NAMESPACES.map(value => `'${value}'`).join(", ")})`;

function createPostgresPipelineCheckpointStore({ query } = {}) {
  async function readPipelineCheckpoint(taskId) {
    const result = await query(`
      SELECT data
      FROM wiki_pipeline_stage_checkpoints
      WHERE task_id = $1
        AND (status <> 'completed' OR expires_at IS NULL OR expires_at > now())
      LIMIT 1
    `, [String(taskId || "").trim()]);
    return result?.rows?.[0]?.data || null;
  }

  async function writePipelineCheckpoint(taskId, checkpoint = {}, meta = {}) {
    assertGenericCheckpointAccess(taskId, meta.namespace);
    const id = String(taskId || "").trim();
    if (!id) throw new TypeError("pipeline checkpoint taskId is required");
    if (meta.leaseId) return writeClaimedCheckpoint(id, checkpoint, meta);
    const result = await query(`
      INSERT INTO wiki_pipeline_stage_checkpoints
        (task_id, namespace, owner_type, owner_id, status, input_revision,
         design_version, prompt_version, data, expires_at, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, now(), now())
      ON CONFLICT (task_id) DO NOTHING
      RETURNING revision
    `, [
      id,
      meta.namespace || "pipeline",
      meta.ownerType || "",
      meta.ownerId || "",
      meta.status || checkpoint.stage || "running",
      checkpoint.inputRevision || "",
      checkpoint.designVersion || "",
      checkpoint.promptVersion || "",
      JSON.stringify(checkpoint),
      meta.expiresAt || null
    ]);
    return result?.rows?.length
      ? Result.ok({ taskId: id, checkpoint, revision: Number(result.rows[0].revision || 0) })
      : Result.fail("Checkpoint already exists; an active lease is required", { conflict: true, taskId: id });
  }

  async function claimPipelineCheckpoint(taskId, checkpoint = {}, meta = {}) {
    assertGenericCheckpointAccess(taskId, meta.namespace);
    const id = String(taskId || "").trim();
    const leaseId = String(meta.leaseId || "").trim();
    if (!id || !leaseId) throw new TypeError("pipeline checkpoint taskId and leaseId are required");
    const leaseDurationMs = Math.max(1000, Number(meta.leaseDurationMs || 15 * 60 * 1000));
    const result = await query(`
      INSERT INTO wiki_pipeline_stage_checkpoints
        (task_id, namespace, owner_type, owner_id, status, input_revision,
         design_version, prompt_version, data, lease_id, lease_expires_at, revision,
         expires_at, created_at, updated_at)
      VALUES ($1, $2, $3, $4, 'running', $5, $6, $7, $8::jsonb, $9,
              now() + ($10::bigint * interval '1 millisecond'), 1, $11, now(), now())
      ON CONFLICT (task_id) DO UPDATE SET
        lease_id = EXCLUDED.lease_id,
        lease_expires_at = EXCLUDED.lease_expires_at,
        status = 'running',
        revision = wiki_pipeline_stage_checkpoints.revision + 1,
        updated_at = now()
      WHERE wiki_pipeline_stage_checkpoints.status <> 'completed'
        AND wiki_pipeline_stage_checkpoints.${genericOwnerSql}
        AND (wiki_pipeline_stage_checkpoints.lease_expires_at IS NULL
          OR wiki_pipeline_stage_checkpoints.lease_expires_at <= now()
          OR wiki_pipeline_stage_checkpoints.lease_id = EXCLUDED.lease_id)
      RETURNING data, revision
    `, [
      id, meta.namespace || "pipeline", meta.ownerType || "", meta.ownerId || "",
      checkpoint.inputRevision || "", checkpoint.designVersion || "", checkpoint.promptVersion || "",
      JSON.stringify(checkpoint), leaseId, leaseDurationMs, meta.expiresAt || null
    ]);
    const row = result?.rows?.[0];
    return row ? { ok: true, taskId: id, checkpoint: row.data || checkpoint, revision: Number(row.revision || 0) } : null;
  }

  async function releasePipelineCheckpoint(taskId, meta = {}) {
    assertGenericCheckpointAccess(taskId, meta.namespace);
    const result = await query(`
      UPDATE wiki_pipeline_stage_checkpoints
      SET status = $3,
          lease_id = '',
          lease_expires_at = NULL,
          updated_at = now()
      WHERE task_id = $1 AND lease_id = $2
        AND ${genericOwnerSql}
        AND lease_expires_at > now()
        AND (status <> 'completed' OR $3 = 'completed')
      RETURNING task_id
    `, [String(taskId || "").trim(), String(meta.leaseId || "").trim(), meta.status || "completed"]);
    return Boolean(result?.rows?.length);
  }

  async function writeClaimedCheckpoint(id, checkpoint, meta) {
    const leaseDurationMs = Math.max(1000, Number(meta.leaseDurationMs || 15 * 60 * 1000));
    const result = await query(`
      UPDATE wiki_pipeline_stage_checkpoints
      SET namespace = $3,
          owner_type = $4,
          owner_id = $5,
          status = $6,
          input_revision = $7,
          design_version = $8,
          prompt_version = $9,
          data = $10::jsonb || jsonb_build_object('effectResults', COALESCE(data->'effectResults', '{}'::jsonb)),
          lease_expires_at = now() + ($11::bigint * interval '1 millisecond'),
          revision = revision + 1,
          updated_at = now()
      WHERE task_id = $1 AND lease_id = $2 AND lease_expires_at > now()
        AND ${genericOwnerSql}
        AND status <> 'completed'
        AND ($12::bigint IS NULL OR revision = $12)
      RETURNING revision
    `, [
      id, String(meta.leaseId), meta.namespace || "pipeline", meta.ownerType || "", meta.ownerId || "",
      meta.status || checkpoint.stage || "running", checkpoint.inputRevision || "",
      checkpoint.designVersion || "", checkpoint.promptVersion || "", JSON.stringify(checkpoint), leaseDurationMs,
      meta.expectedRevision ?? null
    ]);
    if (!result?.rows?.length) return Result.fail("Checkpoint lease or revision conflict", { conflict: true, taskId: id });
    return Result.ok({ taskId: id, checkpoint, revision: Number(result.rows[0].revision || 0) });
  }

  async function renewPipelineCheckpoint(taskId, meta = {}) {
    assertGenericCheckpointAccess(taskId, meta.namespace);
    const result = await query(`
      WITH locked AS MATERIALIZED (
        SELECT task_id, lease_expires_at FROM wiki_pipeline_stage_checkpoints
        WHERE task_id = $1 AND lease_id = $2 AND status <> 'completed'
          AND ${genericOwnerSql}
        FOR UPDATE
      )
      UPDATE wiki_pipeline_stage_checkpoints
      SET lease_expires_at = clock_timestamp() + ($3::bigint * interval '1 millisecond'), updated_at = clock_timestamp()
      WHERE task_id IN (SELECT task_id FROM locked WHERE lease_expires_at > clock_timestamp())
      RETURNING revision
    `, [taskId, meta.leaseId, Math.max(1000, Number(meta.leaseDurationMs || 900000))]);
    return result?.rows?.length ? Result.ok() : Result.fail("Checkpoint lease lost", { conflict: true });
  }

  async function readLatestPipelineCheckpoint({ namespace, ownerId }) {
    const result = await query(`
      SELECT task_id, data, status, updated_at, lease_expires_at FROM wiki_pipeline_stage_checkpoints
      WHERE namespace = $1 AND owner_id = $2
      ORDER BY updated_at DESC LIMIT 1
    `, [namespace, ownerId]);
    return result?.rows?.[0] || null;
  }

  async function cleanupPipelineCheckpoints({ limit = 100 } = {}) {
    const result = await query(`
      DELETE FROM wiki_pipeline_stage_checkpoints WHERE task_id IN (
        SELECT task_id FROM wiki_pipeline_stage_checkpoints
        WHERE status = 'completed' AND expires_at < now() AND (lease_expires_at IS NULL OR lease_expires_at < now())
          AND namespace <> '${RADAR_MODEL_BUDGET_NAMESPACE}'
          AND task_id NOT LIKE '${RADAR_MODEL_BUDGET_NAMESPACE}:%'
        ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
      ) RETURNING task_id
    `, [Math.min(1000, Math.max(1, Number(limit) || 100))]);
    return Result.ok({ deleted: result?.rows?.length || 0 });
  }

  return { readPipelineCheckpoint, writePipelineCheckpoint, claimPipelineCheckpoint, releasePipelineCheckpoint,
    renewPipelineCheckpoint, readLatestPipelineCheckpoint, cleanupPipelineCheckpoints };
}

async function assertPipelineLeaseWithQuery(query, lease) {
  if (!lease) return;
  assertGenericCheckpointAccess(lease.taskId);
  const result = await query(`
    WITH locked AS MATERIALIZED (
      SELECT task_id, data, lease_expires_at FROM wiki_pipeline_stage_checkpoints
      WHERE task_id = $1 AND lease_id = $2 AND status <> 'completed'
        AND ${genericOwnerSql}
      FOR UPDATE
    )
    SELECT task_id, data FROM locked WHERE lease_expires_at > clock_timestamp()
  `, [lease.taskId, lease.leaseId]);
  if (!result?.rows?.length) {
    const error = new Error("Pipeline lease lost before commit");
    error.code = "conflict";
    throw error;
  }
  return result.rows[0].data?.effectResults || {};
}

async function recordPipelineEffectWithQuery(query, lease, step, result) {
  if (!lease) return;
  assertGenericCheckpointAccess(lease.taskId);
  await query(`
    UPDATE wiki_pipeline_stage_checkpoints
    SET data = jsonb_set(data, '{effectResults}', COALESCE(data->'effectResults', '{}'::jsonb) || $3::jsonb)
    WHERE task_id = $1 AND lease_id = $2
      AND ${genericOwnerSql}
  `, [lease.taskId, lease.leaseId, JSON.stringify({ [step]: result })]);
}

module.exports = { createPostgresPipelineCheckpointStore, assertPipelineLeaseWithQuery, recordPipelineEffectWithQuery };
