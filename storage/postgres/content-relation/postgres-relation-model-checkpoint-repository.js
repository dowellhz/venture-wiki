"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockRelationExecution } = require("./postgres-relation-execution-guard.js");
const { validateRelationModelCheckpoint, MODEL_CHECKPOINTS } = require("../../../content-relation/relation-model-checkpoint-contract.js");

function createRelationModelCheckpointRepository({ postgresWikiStore }) {
  async function withExecution(task, execution, action) {
    if (!MODEL_CHECKPOINTS[task?.projectorKey] || execution?.taskId !== task.id) return invalid();
    return postgresWikiStore.withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const owned = await lockRelationExecution(tx, execution, task);
      if (!owned.ok) return rollback(owned);
      const revision = owned.row.data?.modelCheckpointRevision ?? 0;
      if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) return rollback(invalid());
      const result = await action(tx, owned.row.data?.modelCheckpoints || {}, revision);
      if (result?.ok !== true) return rollback(result);
      const after = await lockRelationExecution(tx, execution, task);
      return after.ok ? result : rollback(after);
    }));
  }
  function readProjectionModelCheckpoint(task, execution) {
    return withExecution(task, execution, async (_tx, checkpointData, revision) => {
      if (!checkpointData || typeof checkpointData !== "object" || Array.isArray(checkpointData)) return invalid();
      if (Object.keys(checkpointData).length) {
        const validated = validateRelationModelCheckpoint(task, checkpointData);
        if (!validated.ok) return validated;
      }
      return Result.ok({ checkpointData, revision });
    });
  }
  function writeProjectionModelCheckpoint(task, execution, patch, { expectedRevision } = {}) {
    return withExecution(task, execution, async (tx, previous, revision) => {
      if (revision !== expectedRevision) return Result.fail("关系 checkpoint 版本已变化", { code: "RELATION_MODEL_CHECKPOINT_CONFLICT", conflict: true });
      const validated = validateRelationModelCheckpoint(task, patch, previous);
      if (!validated.ok) return validated;
      const saved = await tx.query(`UPDATE content_relation_projection_tasks
        SET data=data || jsonb_build_object('modelCheckpoints', $2::jsonb, 'modelCheckpointRevision', $3::bigint),
          updated_at=clock_timestamp()
        WHERE id=$1 AND data->>'executionId'=$4 AND status='running' RETURNING id`,
      [task.id, JSON.stringify(validated.checkpointData), revision + 1, execution.executionId]);
      return saved.rows?.length === 1 ? Result.ok({ revision: revision + 1 }) : invalid();
    });
  }
  return { readProjectionModelCheckpoint, writeProjectionModelCheckpoint };
}
function invalid() { return Result.fail("关系 checkpoint 持久化未确认或身份不符", { code: "RELATION_MODEL_CHECKPOINT_INVALID" }); }
module.exports = { createRelationModelCheckpointRepository };
