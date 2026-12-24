"use strict";
const { withRetry } = require("../../../shared/retry.js");

const { bindIndexBudgetOwnerWithClient } = require("./postgres-index-budget-owner-binding.js");
const { resolveIndexBudgetIdentity } = require("../../../ingest/material/index-model-budget-identity.js");
const { validateModelBudgetWrite } = require("../../../ai/model-budget-write-contract.js");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { RADAR_MODEL_BUDGET_NAMESPACE: NAMESPACE, INDEX_MODEL_BUDGET_NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");
const { RETIRED_MODEL_BUDGET_KIND } = require("../../../ai/model-budget-retirement.js");
const { lockIndexBudgetTarget } = require("./postgres-index-budget-execution-guard.js");
const { createPostgresTaskArtifactRepository } = require("../task-artifacts/postgres-task-artifact-repository.js");

function isRolledBackTransaction(error) {
  return ["40001", "40P01"].includes(error?.code);
}

function createPostgresIndexModelBudgetStore({ withClient, artifactLimits, initializeStandaloneBudget = null }) {
  const artifacts = createPostgresTaskArtifactRepository({ limits: artifactLimits,
    withOwnedTask: (identity, action) => withOwnedBudget(identity, (tx) => action(tx)) });

  async function withOwnedBudget(execution, action, opening = false) {
    try {
      const transact = withRetry(() => withClient(client => withTransaction(client, async (tx, { rollback }) => {
        await tx.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE");
        const binding = await lockIndexBudgetTarget(tx, execution);
        if (!binding.ok) return rollback(binding);
        const resolved = resolveIndexBudgetIdentity(binding, execution);
        if (!resolved.ok) return rollback(resolved);
        const { identity } = resolved;
        if (!opening && Object.keys(identity).some(key => execution[key] !== identity[key])) {
          return rollback(conflict("索引预算归属或目标已变化"));
        }
        const standalone = identity.ownerKind === "standalone";
        const namespace = standalone ? INDEX_MODEL_BUDGET_NAMESPACE : NAMESPACE;
        const ownerType = standalone ? `index_${identity.targetKind}` : "radar_candidate";
        const ownerId = standalone ? identity.targetId : identity.candidateKey;
        const key = `${namespace}:${identity.taskId}`;
        const frozen = await bindIndexBudgetOwnerWithClient(tx, identity, key, { allowCreate: opening });
        if (!frozen.ok) return rollback(frozen);
        let row = (await tx.query(`SELECT data,revision,owner_type,owner_id,namespace
          FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE`, [key])).rows?.[0];
        if (!row && standalone && opening) {
          if (typeof initializeStandaloneBudget !== "function") return rollback(Result.fail("独立索引预算准入策略未配置", {
            code: "INDEX_MODEL_BUDGET_ADMISSION_REQUIRED", retryable: false
          }));
          const initialized = await initializeStandaloneBudget({ identity, binding });
          if (initialized?.ok !== true || initialized.checkpoint?.taskId !== identity.taskId) return rollback(
            initialized?.ok === false ? initialized : conflict("独立索引准入未确认"));
          row = (await tx.query(`INSERT INTO wiki_pipeline_stage_checkpoints
            (task_id,namespace,owner_type,owner_id,status,design_version,data,revision)
            VALUES($1,$2,$3,$4,'running','1',$5::jsonb,1)
            ON CONFLICT(task_id) DO NOTHING RETURNING data,revision,owner_type,owner_id,namespace`,
          [key, namespace, ownerType, ownerId, JSON.stringify(initialized.checkpoint)])).rows?.[0];
        }
        if (!row || row.owner_type !== ownerType || row.owner_id !== ownerId
          || row.namespace !== namespace || row.data?.taskId !== identity.taskId) {
          return rollback(conflict("索引缺少匹配的原业务账本，不能重新授予额度"));
        }
        if (row.data.kind === RETIRED_MODEL_BUDGET_KIND) return rollback(conflict("原业务账本已退役"));
        const result = await action(tx, { key, row, identity });
        if (result?.ok !== true) return rollback(result);
        const after = await lockIndexBudgetTarget(tx, execution);
        if (!after.ok) return rollback(after);
        const confirmed = resolveIndexBudgetIdentity(after, execution);
        if (!confirmed.ok || Object.keys(identity).some(key => confirmed.identity[key] !== identity[key])) {
          return rollback(conflict("索引预算写入期间归属变化"));
        }
        return result;
      })), { maxAttempts: 3, baseDelayMs: 25, shouldRetry: isRolledBackTransaction });
      return await transact();
    } catch (error) {
      return Result.fail(error, { code: "INDEX_MODEL_BUDGET_STORAGE_UNCONFIRMED",
        causeCode: error.code, retryable: isRolledBackTransaction(error) });
    }
  }

  function openIndexModelBudget(execution) {
    return withOwnedBudget(execution, async (_tx, { row, identity }) => Result.ok({
      identity, checkpoint: row.data, revision: Number(row.revision),
      modelArtifactStore: Object.freeze({
        read: reference => artifacts.read(identity, reference),
        write: (value, options) => artifacts.write(identity, value, options),
        find: requestKey => artifacts.find(identity, requestKey)
      })
    }), true);
  }

  function writeIndexModelBudget(identity, checkpoint, { expectedRevision } = {}) {
    if (!checkpoint || checkpoint.taskId !== identity?.taskId || !Number.isSafeInteger(expectedRevision)) {
      return Promise.resolve(conflict("索引预算写入身份或版本无效"));
    }
    return withOwnedBudget(identity, async (tx, { key, row }) => {
      if (Number(row.revision) !== expectedRevision) return conflict("索引预算版本冲突，必须重读");
      const valid = validateModelBudgetWrite(row.data, checkpoint, { taskId: identity.taskId,
        attemptId: JSON.stringify([identity.jobId, identity.leaseId]) });
      if (!valid.ok) return valid;
      const saved = await tx.query(`UPDATE wiki_pipeline_stage_checkpoints
        SET data=$2::jsonb,revision=revision+1,updated_at=clock_timestamp()
        WHERE task_id=$1 AND revision=$3 RETURNING revision`, [key, JSON.stringify(checkpoint), expectedRevision]);
      return saved.rows?.length ? Result.ok({ revision: Number(saved.rows[0].revision) }) : conflict("索引预算版本冲突");
    });
  }
  return { openIndexModelBudget, writeIndexModelBudget };
}
function conflict(error) {
  return Result.fail(error, { code: "INDEX_MODEL_BUDGET_CONFLICT", conflict: true, retryable: false });
}
module.exports = { createPostgresIndexModelBudgetStore };
