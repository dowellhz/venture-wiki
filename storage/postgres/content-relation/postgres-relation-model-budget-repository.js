"use strict";
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { observeModelBudget } = require("../../../ai/model-budget-observation.js");
const { validateModelBudgetCheckpoint } = require("../../../ai/model-call-budget-service.js");
const { lockRelationExecution } = require("./postgres-relation-execution-guard.js");
const { MODEL_CHECKPOINTS } = require("../../../content-relation/relation-model-checkpoint-contract.js");

function createRelationModelBudgetRepository({ postgresWikiStore }) {
  async function withExecution(task, execution, action) {
    if (!MODEL_CHECKPOINTS[task?.projectorKey] || execution?.taskId !== task.id) return invalid();
    return postgresWikiStore.withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const owned = await lockRelationExecution(tx, execution, task);
      if (!owned.ok) return rollback(owned);
      const data = owned.row.data || {};
      if (data.localModelBudgetVersion !== 1) return rollback(Result.fail("历史关系模型消耗尚未核对，不能按零消耗初始化", {
        code: "RELATION_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false
      }));
      const revision = data.localModelBudgetRevision ?? 0;
      if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) return rollback(invalid());
      const checkpoint = data.localModelBudget ?? null;
      if ((revision === 0) !== (checkpoint === null)) return rollback(invalid());
      if (checkpoint && !validate(task, checkpoint)) return rollback(invalid());
      const result = await action(tx, checkpoint, revision);
      if (result?.ok !== true) return rollback(result);
      const after = await lockRelationExecution(tx, execution, task);
      return after.ok ? result : rollback(after);
    }));
  }
  function readProjectionModelBudget(task, execution) {
    return withExecution(task, execution, async (_tx, checkpoint, revision) => Result.ok({ checkpoint, revision }));
  }
  function writeProjectionModelBudget(task, execution, checkpoint, { expectedRevision } = {}) {
    return withExecution(task, execution, async (tx, previous, revision) => {
      if (revision !== expectedRevision) return Result.fail("关系模型预算版本已变化", { code: "RELATION_MODEL_BUDGET_CONFLICT", conflict: true });
      if (!validate(task, checkpoint) || previous && (
        checkpoint.startedAt !== previous.startedAt || checkpoint.requestOutputTokenLimit !== previous.requestOutputTokenLimit
        || Object.keys(previous.limits).some(key => previous.limits[key] !== checkpoint.limits[key])
        || previous.calls.some((call, index) => {
          const next = checkpoint.calls[index];
          return !next || Object.keys(call).some(key => !["status", "actualTokens", "completedAt"].includes(key) && call[key] !== next[key])
            || call.status === "succeeded" && stableSerialize(call) !== stableSerialize(next)
            || call.status === "uncertain" && next.status === "reserved";
        })
      )) return invalid();
      if (checkpoint.calls.some((call, index) => {
        const old = previous?.calls[index];
        return (!old || stableSerialize(old) !== stableSerialize(call)) && call.attemptId !== execution.executionId;
      })) return invalid();
      const observed = observeModelBudget(checkpoint);
      if (!observed.ok) return invalid();
      const summary = { usage: observed.usage, limits: observed.limits, startedAt: checkpoint.startedAt };
      const saved = await tx.query(`UPDATE content_relation_projection_tasks
        SET data=data || jsonb_build_object('localModelBudget', $2::jsonb, 'localModelBudgetRevision', $3::bigint, 'localModelBudgetSummary', $5::jsonb),
          updated_at=clock_timestamp()
        WHERE id=$1 AND data->>'executionId'=$4 AND status='running' RETURNING id`,
      [task.id, JSON.stringify(checkpoint), revision + 1, execution.executionId, JSON.stringify(summary)]);
      return saved.rows?.length === 1 ? Result.ok({ revision: revision + 1 }) : invalid();
    });
  }
  return { readProjectionModelBudget, writeProjectionModelBudget };
}
function validate(task, checkpoint) {
  try {
    if (checkpoint.migration || checkpoint.migrationReserve || checkpoint.operationBudgets
      || ["maxCalls", "maxTokens", "maxDurationMs"].some(key => !Number.isSafeInteger(checkpoint.limits?.[key]) || checkpoint.limits[key] <= 0)
      || !Number.isSafeInteger(checkpoint.requestOutputTokenLimit) || checkpoint.requestOutputTokenLimit <= 0
      || checkpoint.calls.length > 100 || Buffer.byteLength(JSON.stringify(checkpoint), "utf8") > 131072) return false;
    validateModelBudgetCheckpoint(checkpoint, task.id, checkpoint.limits);
    return true;
  } catch { return false; }
}
function invalid() { return Result.fail("关系模型预算身份或累计消耗不兼容", { code: "RELATION_MODEL_BUDGET_INVALID", retryable: false }); }
module.exports = { createRelationModelBudgetRepository };
