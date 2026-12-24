"use strict";

const { randomUUID } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { deterministicId } = require("../../../content-relation/relation-model.js");

function createProjectionTaskLifecycleRepository({ postgresWikiStore } = {}) {
  async function enqueueProjectionTask({
    ownerType,
    ownerId,
    projectorKey,
    sourceRevision = "",
    actor = "",
    reason = "",
    requeueCompleted = false
  } = {}) {
    const taskId = deterministicId("crt", `${ownerType}:${ownerId}:${projectorKey}`);
    let result = await postgresWikiStore.query(`
      INSERT INTO content_relation_projection_tasks
        (id, owner_type, owner_id, projector_key, source_revision, status, attempts,
         next_attempt_at, error, data, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, 'pending', 0, now(), '', $6::jsonb, now(), now())
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = 'pending',
        attempts = CASE
          WHEN content_relation_projection_tasks.source_revision = EXCLUDED.source_revision
            AND NOT $7::boolean
            THEN content_relation_projection_tasks.attempts
          ELSE 0
        END,
        next_attempt_at = now(),
        error = '',
        data = content_relation_projection_tasks.data || (EXCLUDED.data - 'modelBudgetVersion' - 'localModelBudgetVersion'),
        updated_at = now()
      WHERE content_relation_projection_tasks.status NOT IN ('running', 'pending', 'failed')
        AND (content_relation_projection_tasks.source_revision <> EXCLUDED.source_revision
          OR ($7::boolean AND content_relation_projection_tasks.status = 'completed'))
      RETURNING *
    `, [
      taskId,
      ownerType,
      ownerId,
      projectorKey,
      sourceRevision,
      JSON.stringify({ actor, reason: String(reason || ""), modelBudgetVersion: 1, localModelBudgetVersion: 1 }),
      requeueCompleted === true
    ]);
    const deduplicated = !result.rows?.length;
    if (deduplicated) {
      result = await postgresWikiStore.query(`
        SELECT *
        FROM content_relation_projection_tasks
        WHERE owner_type = $1 AND owner_id = $2 AND projector_key = $3
        LIMIT 1
      `, [ownerType, ownerId, projectorKey]);
    }
    return Result.ok({ task: mapTaskRow(result.rows?.[0] || {}), deduplicated });
  }

  async function readEntryProjectionTarget(entryId) {
    const result = await postgresWikiStore.query(`
      SELECT content_hash, entry_type, status, COALESCE(data->>'renderMode', '') AS render_mode
      FROM wiki_entries
      WHERE id = $1
      LIMIT 1
    `, [entryId]);
    const row = result.rows?.[0];
    if (!row) return null;
    return {
      sourceRevision: row.content_hash || "",
      isIndustryReport: row.entry_type === "行业" && row.render_mode === "markdown",
      isContentConnectable: row.status === "已发布" && (
        row.entry_type === "速递"
        || (row.entry_type === "行业" && row.render_mode === "markdown")
      )
    };
  }

  async function claimProjectionTasks({
    limit = 10,
    includeAiExtraction = true,
    includeContentConnections = true
  } = {}) {
    return postgresWikiStore.withClient((client) => withTransaction(client, async (tx) => {
      await tx.query(`WITH expired AS (
        SELECT id FROM content_relation_projection_tasks
        WHERE attempts >= 5 AND (status IN ('pending', 'failed')
          OR (status='running' AND lease_expires_at <= clock_timestamp()))
        ORDER BY lease_expires_at, id FOR UPDATE SKIP LOCKED LIMIT $1
      ) UPDATE content_relation_projection_tasks task SET status='dead_letter',
        error='Projection execution attempts exhausted', next_attempt_at=NULL,
        lease_expires_at=NULL, updated_at=clock_timestamp()
        FROM expired WHERE task.id=expired.id`, [Math.max(1, Math.min(Number(limit || 10), 50))]);
      const result = await tx.query(`
        WITH selected AS (
          SELECT id
          FROM content_relation_projection_tasks
          WHERE ((status IN ('pending', 'failed')
              AND (next_attempt_at IS NULL OR next_attempt_at <= clock_timestamp()))
            OR (status='running' AND lease_expires_at <= clock_timestamp()))
            AND attempts < 5
            AND ($3::boolean OR projector_key <> 'ai_relation_extraction_v1')
            AND ($4::boolean OR projector_key <> 'content_connection_planner_v1')
          ORDER BY CASE projector_key
              WHEN 'authoritative_entry_v1' THEN 0
              WHEN 'us_company_funding_v1' THEN 1
              WHEN 'industry_research_graph_v1' THEN 2
              WHEN 'ai_relation_extraction_v1' THEN 3
              WHEN 'content_connection_planner_v1' THEN 4
              ELSE 5
            END,
            next_attempt_at NULLS FIRST, updated_at, id
          FOR UPDATE SKIP LOCKED
          LIMIT $2
        )
        UPDATE content_relation_projection_tasks task
        SET status = 'running',
            attempts = task.attempts + 1,
            data = task.data || jsonb_build_object('executionId', $1::text),
            lease_expires_at = clock_timestamp() + interval '120 seconds',
            execution_deadline = clock_timestamp() + interval '15 minutes',
            updated_at = clock_timestamp()
        FROM selected
        WHERE task.id = selected.id
        RETURNING task.*
      `, [
        randomUUID(),
        Math.max(1, Math.min(Number(limit || 10), 50)),
        includeAiExtraction === true,
        includeContentConnections === true
      ]);
      return (result.rows || []).map(mapTaskRow);
    }));
  }

  async function completeProjectionTask(taskId, { result = {}, executionId } = {}) {
    if (!executionId) return executionConflict();
    const updated = await postgresWikiStore.query(`
      WITH execution_owner AS MATERIALIZED (
        SELECT id, status, data, lease_expires_at, execution_deadline
        FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE
      ) UPDATE content_relation_projection_tasks task
      SET status = 'completed',
          lease_expires_at = NULL,
          next_attempt_at = NULL,
          error = '',
          data = task.data || $2::jsonb,
          updated_at = clock_timestamp()
      FROM execution_owner
      WHERE task.id=execution_owner.id AND task.id = $1 AND execution_owner.status = 'running' AND execution_owner.data->>'executionId' = $3
        AND execution_owner.lease_expires_at > clock_timestamp() AND execution_owner.execution_deadline > clock_timestamp()
      RETURNING task.*
    `, [taskId, JSON.stringify({ result: summarizeProjectionResult(result) }), executionId]);
    return updated.rows?.length ? Result.ok({ task: mapTaskRow(updated.rows[0]) }) : executionConflict();
  }

  async function failProjectionTask(taskId, {
    error = "",
    nextAttemptAt = null,
    terminal = false,
    executionId
  } = {}) {
    if (!executionId) return executionConflict();
    const updated = await postgresWikiStore.query(`
      WITH execution_owner AS MATERIALIZED (
        SELECT id, status, data, lease_expires_at, execution_deadline
        FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE
      ) UPDATE content_relation_projection_tasks task
      SET status = $4,
          lease_expires_at = NULL,
          next_attempt_at = $2,
          error = $3,
          data = task.data || $5::jsonb,
          updated_at = clock_timestamp()
      FROM execution_owner
      WHERE task.id=execution_owner.id AND task.id = $1 AND execution_owner.status = 'running' AND execution_owner.data->>'executionId' = $6
        AND execution_owner.lease_expires_at > clock_timestamp() AND execution_owner.execution_deadline > clock_timestamp()
      RETURNING task.*
    `, [
      taskId,
      terminal ? null : nextAttemptAt,
      String(error || "").slice(0, 1000),
      terminal ? "dead_letter" : "failed",
      JSON.stringify({ terminal: Boolean(terminal) }),
      executionId
    ]);
    return updated.rows?.length ? Result.ok({ task: mapTaskRow(updated.rows[0]) }) : executionConflict();
  }

  async function renewProjectionTask(taskId, { executionId } = {}) {
    if (!executionId) return executionConflict();
    const updated = await postgresWikiStore.query(`WITH execution_owner AS MATERIALIZED (
        SELECT id, status, data, lease_expires_at, execution_deadline
        FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE
      ) UPDATE content_relation_projection_tasks task
      SET lease_expires_at=LEAST(task.execution_deadline, clock_timestamp()+interval '120 seconds'),
        updated_at=clock_timestamp()
      FROM execution_owner
      WHERE task.id=execution_owner.id AND task.id=$1 AND execution_owner.status='running' AND execution_owner.data->>'executionId'=$2
        AND execution_owner.lease_expires_at > clock_timestamp() AND execution_owner.execution_deadline > clock_timestamp()
      RETURNING task.*`, [taskId, executionId]);
    return updated.rows?.length ? Result.ok({ task: mapTaskRow(updated.rows[0]) }) : executionConflict();
  }

  return {
    enqueueProjectionTask,
    renewProjectionTask,
    readEntryProjectionTarget,
    claimProjectionTasks,
    completeProjectionTask,
    failProjectionTask
  };
}

function mapTaskRow(row = {}) {
  return {
    id: row.id || "",
    ownerType: row.owner_type || "",
    ownerId: row.owner_id || "",
    projectorKey: row.projector_key || "",
    sourceRevision: row.source_revision || "",
    status: row.status || "",
    attempts: Number(row.attempts || 0),
    nextAttemptAt: row.next_attempt_at || null,
    leaseExpiresAt: row.lease_expires_at || null,
    executionDeadline: row.execution_deadline || null,
    error: row.error || "",
    data: row.data || {},
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function summarizeProjectionResult(result = {}) {
  return {
    ok: result.ok !== false,
    entryId: result.entryId || "",
    sourceRevision: result.sourceRevision || "",
    projectors: Array.isArray(result.projectors)
      ? result.projectors.map((item) => ({
        projectorKey: item.projectorKey,
        nodes: item.nodes,
        assertions: item.assertions,
        evidence: item.evidence
      }))
      : []
  };
}

function executionConflict() {
  return Result.fail("关系投影执行已被替换或缺少领取身份", {
    code: "RELATION_PROJECTION_EXECUTION_CONFLICT", conflict: true, retryable: false
  });
}

module.exports = {
  createProjectionTaskLifecycleRepository,
  mapTaskRow
};
