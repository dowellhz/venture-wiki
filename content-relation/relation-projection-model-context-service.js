"use strict";
const { Result } = require("../shared/result.js");
const { MODEL_CHECKPOINTS } = require("./relation-model-checkpoint-contract.js");

function createRelationProjectionModelContextService({ repository, prepareRadarBudget, prepareLocalBudget }) {
  async function prepare(task, context) {
    if (!MODEL_CHECKPOINTS[task.projectorKey]) return Result.ok({ context });
    if (!repository?.readProjectionModelCheckpoint || !repository?.writeProjectionModelCheckpoint) return unavailable();
    const execution = context.relationExecution;
    const loaded = await repository.readProjectionModelCheckpoint(task, execution);
    if (loaded?.ok !== true) return loaded || unavailable();
    if (!Number.isSafeInteger(loaded.revision) || loaded.revision < 0 || !loaded.checkpointData) return unavailable();
    let revision = loaded.revision;
    const modelContext = { ...context, modelCheckpointTaskId: task.id,
      checkpointData: structuredClone(loaded.checkpointData),
      checkpoint: async patch => {
        const saved = await repository.writeProjectionModelCheckpoint(task, execution, patch, { expectedRevision: revision });
        if (saved?.ok === true) revision = saved.revision;
        return saved;
      }
    };
    if (typeof prepareLocalBudget !== "function") return unavailable();
    if (task.projectorKey !== "ai_relation_extraction_v1") return prepareLocalBudget(task, modelContext);
    if (typeof prepareRadarBudget !== "function") return unavailable();
    const prepared = await prepareRadarBudget({ id: task.id, payload: { entryId: task.ownerId } }, {
      ...modelContext, executionLease: { jobId: task.id, leaseId: execution.executionId }
    });
    if (prepared?.ok !== true) return prepared || unavailable();
    return prepareLocalBudget(task, prepared.context);
  }
  return { prepare };
}
function unavailable() { return Result.fail("关系模型需要原业务预算和持久化 checkpoint", { code: "RELATION_MODEL_CONTEXT_UNAVAILABLE" }); }
module.exports = { createRelationProjectionModelContextService };
