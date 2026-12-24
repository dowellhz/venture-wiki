"use strict";
const { Result } = require("../shared/result.js");

function createRelationModelBudgetContextService({ repository, createBudgetService, policy, now = Date.now }) {
  async function prepare(task, context) {
    if (context.modelCallBudget) return Result.ok({ context });
    if (!repository?.readProjectionModelBudget || !repository?.writeProjectionModelBudget) return unavailable();
    try {
      const execution = context.relationExecution;
      const loaded = await repository.readProjectionModelBudget(task, execution);
      if (loaded?.ok !== true) return loaded || unavailable();
      if (!Number.isSafeInteger(loaded.revision) || loaded.revision < 0) return unavailable();
      let revision = loaded.revision;
      const save = async checkpoint => {
        const saved = await repository.writeProjectionModelBudget(task, execution, checkpoint, { expectedRevision: revision });
        if (saved?.ok === true) revision = saved.revision;
        return saved;
      };
      let checkpoint = loaded.checkpoint;
      if (!checkpoint) {
        if (["maxCalls", "maxTokens", "maxDurationMs", "outputTokenLimit"].some(key =>
          !Number.isSafeInteger(policy?.[key]) || policy[key] <= 0)) return unavailable();
        checkpoint = { version: 1, taskId: task.id, startedAt: now(), calls: [],
          limits: { maxCalls: policy.maxCalls, maxTokens: policy.maxTokens, maxDurationMs: policy.maxDurationMs },
          requestOutputTokenLimit: policy.outputTokenLimit };
        const saved = await save(checkpoint);
        if (saved?.ok !== true) return saved || unavailable();
      }
      if (!Number.isSafeInteger(checkpoint.requestOutputTokenLimit) || checkpoint.requestOutputTokenLimit <= 0) return unavailable();
      const budget = createBudgetService({ taskId: task.id, attemptId: execution.executionId,
        policy: checkpoint.limits, checkpoint, saveCheckpoint: save, now });
      return Result.ok({ context: { ...context, modelCallBudget: budget,
        ...(typeof repository.writeLateProjectionModelArtifact === "function" ? { lateModelArtifactStore: Object.freeze({
          write: (value, options) => repository.writeLateProjectionModelArtifact(task, execution, value, options)
        }) } : {}),
        modelCallOutputTokenLimit: checkpoint.requestOutputTokenLimit } });
    } catch (error) {
      return Result.fail(error, { code: "RELATION_MODEL_BUDGET_UNAVAILABLE", retryable: false });
    }
  }
  return { prepare };
}
function unavailable() {
  return Result.fail("关系模型需要已确认的持久化预算及原始限额", { code: "RELATION_MODEL_BUDGET_UNAVAILABLE", retryable: false });
}
module.exports = { createRelationModelBudgetContextService };
