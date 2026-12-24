"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { validateModelBudgetCheckpoint } = require("../../../ai/model-call-budget-service.js");
const { observeModelBudget } = require("../../../ai/model-budget-observation.js");
const { createPostgresTaskArtifactRepository } = require("../task-artifacts/postgres-task-artifact-repository.js");

const PROJECTOR = "content_connection_planner_v1";
const RECEIPT_STATUSES = new Set(["completed", "failed", "requeued", "superseded", "expired"]);

function createRelationLateArtifactRepository({ postgresWikiStore } = {}) {
  const artifacts = createPostgresTaskArtifactRepository({
    withOwnedTask: async () => failure("Active relation execution is required for ordinary artifact access")
  });

  async function writeLateProjectionModelArtifact(task, execution, value, options = {}) {
    if (!valid(task, execution, options)) return failure("Invalid late relation artifact identity", "RELATION_LATE_ARTIFACT_IDENTITY_INVALID");
    const prepared = artifacts.prepareArtifact(task.id, value, options.requestKey);
    if (!prepared.ok) return prepared;
    try {
      return await postgresWikiStore.withClient(client => withTransaction(client, async (tx, { rollback }) => {
        await tx.query("SET LOCAL lock_timeout = '2s'");
        await tx.query("SET LOCAL statement_timeout = '10s'");
        await ensureExpiredReceipt(tx, task, execution);
        const receipt = (await tx.query(`SELECT job_type,terminal_status,entry_id,attempt_id
          FROM wiki_job_execution_receipts WHERE job_id=$1 AND lease_id=$2 FOR UPDATE`,
        [task.id, execution.executionId])).rows?.[0];
        if (!receipt || receipt.job_type !== PROJECTOR || !RECEIPT_STATUSES.has(receipt.terminal_status)
          || receipt.entry_id !== task.ownerId || receipt.attempt_id !== task.id) {
          return rollback(failure("Late relation execution receipt does not match", "RELATION_LATE_ARTIFACT_IDENTITY_CONFLICT"));
        }
        const row = (await tx.query(`SELECT data FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE`, [task.id])).rows?.[0];
        const checkpoint = structuredClone(row?.data?.localModelBudget || null);
        const revision = row?.data?.localModelBudgetRevision;
        if (!checkpoint || !Number.isSafeInteger(revision) || revision < 1) {
          return rollback(failure("Late relation budget is unavailable", "RELATION_LATE_ARTIFACT_BUDGET_CONFLICT"));
        }
        try { validateModelBudgetCheckpoint(checkpoint, task.id, checkpoint.limits); }
        catch (error) { return rollback(failure(error, "RELATION_LATE_ARTIFACT_BUDGET_INVALID")); }
        const call = checkpoint.calls.find(item => item.id === options.reservationId);
        if (!call || call.attemptId !== execution.executionId || call.requestRevision !== options.budgetRequestRevision
          || call.status === "succeeded") {
          return rollback(failure("Late relation reservation does not match", "RELATION_LATE_ARTIFACT_BUDGET_CONFLICT"));
        }
        const duplicateSettlement = call.status === "uncertain";
        if (!duplicateSettlement) {
          call.status = "uncertain";
          call.actualTokens = null;
          call.completedAt = Date.now();
          checkpoint.updatedAt = call.completedAt;
          const observed = observeModelBudget(checkpoint);
          if (!observed.ok) return rollback(failure("Late relation budget is invalid", "RELATION_LATE_ARTIFACT_BUDGET_INVALID"));
          const summary = { usage: observed.usage, limits: observed.limits, startedAt: checkpoint.startedAt };
          await tx.query(`UPDATE content_relation_projection_tasks SET data=data || jsonb_build_object(
            'localModelBudget',$2::jsonb,'localModelBudgetRevision',$3::bigint,'localModelBudgetSummary',$4::jsonb),
            updated_at=clock_timestamp() WHERE id=$1`,
          [task.id, JSON.stringify(checkpoint), revision + 1, JSON.stringify(summary)]);
        }
        const saved = await artifacts.writeWithClient(tx, prepared);
        if (!saved.ok) return rollback(saved);
        const metadata = normalizeMetadata(options.metadata);
        const inserted = await tx.query(`INSERT INTO wiki_late_task_artifacts(
          task_id,request_key,job_id,lease_id,candidate_key,artifact_kind,input_revision,budget_request_revision,
          reservation_id,digest,byte_size,metadata
        ) VALUES($1,$2,$1,$3,'',$4,$5,$6,$7,$8,$9,$10::jsonb)
        ON CONFLICT(task_id,request_key) DO NOTHING RETURNING task_id`, [task.id, options.requestKey,
          execution.executionId, options.artifactKind, options.inputRevision, options.budgetRequestRevision,
          options.reservationId, saved.reference.digest, saved.reference.bytes, JSON.stringify(metadata)]);
        if (!inserted.rows?.length) {
          const existing = (await tx.query(`SELECT job_id,lease_id,candidate_key,artifact_kind,input_revision,
            budget_request_revision,reservation_id,digest,byte_size,metadata FROM wiki_late_task_artifacts
            WHERE task_id=$1 AND request_key=$2`, [task.id, options.requestKey])).rows?.[0];
          if (!same(existing, task, execution, options, saved.reference, metadata)) {
            return rollback(failure("Late relation artifact conflicts with immutable evidence", "RELATION_LATE_ARTIFACT_CONFLICT"));
          }
        }
        return Result.ok({ reference: saved.reference, retained: true, duplicate: !inserted.rows?.length,
          budgetSettlement: { reservationId: call.id, status: "uncertain", duplicate: duplicateSettlement } });
      }));
    } catch (error) { return failure(error, "RELATION_LATE_ARTIFACT_UNAVAILABLE", true); }
  }
  return { writeLateProjectionModelArtifact };
}

async function ensureExpiredReceipt(tx, task, execution) {
  const existing = (await tx.query(`SELECT 1 FROM wiki_job_execution_receipts WHERE job_id=$1 AND lease_id=$2`,
    [task.id, execution.executionId])).rows?.[0];
  if (existing) return;
  const row = (await tx.query(`SELECT owner_type,owner_id,projector_key,status,data,lease_expires_at,execution_deadline,
    (lease_expires_at<=clock_timestamp() OR execution_deadline<=clock_timestamp()) AS expired
    FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE`, [task.id])).rows?.[0];
  if (!row || row.owner_type !== task.ownerType || row.owner_id !== task.ownerId || row.projector_key !== PROJECTOR
    || row.status !== "running" || row.data?.executionId !== execution.executionId || !row.expired) return;
  await tx.query(`INSERT INTO wiki_job_execution_receipts(job_id,lease_id,job_type,terminal_status,task_id,
    candidate_key,attempt_id,lease_expires_at,terminal_at,entry_id)
    VALUES($1,$2,$3,'expired','','',$1,$4,clock_timestamp(),$5) ON CONFLICT(job_id,lease_id) DO NOTHING`,
  [task.id, execution.executionId, PROJECTOR, row.lease_expires_at, task.ownerId]);
}
function valid(task, execution, options) {
  return task?.id && task.ownerType === "wiki_entry" && task.ownerId && task.projectorKey === PROJECTOR
    && execution?.taskId === task.id && execution.executionId
    && /^[a-f0-9]{64}$/.test(options.requestKey || "") && /^[a-f0-9]{64}$/.test(options.budgetRequestRevision || "")
    && options.artifactKind && options.inputRevision && options.reservationId;
}
function same(row, task, execution, options, reference, metadata) {
  return row?.job_id === task.id && row.lease_id === execution.executionId && row.candidate_key === ""
    && row.artifact_kind === options.artifactKind && row.input_revision === options.inputRevision
    && row.budget_request_revision === options.budgetRequestRevision && row.reservation_id === options.reservationId
    && row.digest === reference.digest && Number(row.byte_size) === reference.bytes
    && stableSerialize(row.metadata) === stableSerialize(metadata);
}
function normalizeMetadata(value) { return value && typeof value === "object" && !Array.isArray(value) ? structuredClone(value) : {}; }
function failure(error, code = "RELATION_LATE_ARTIFACT_UNAVAILABLE", retryable = false) { return Result.fail(error, { code, retryable }); }
module.exports = { createRelationLateArtifactRepository };
