"use strict";

const { Result } = require("../shared/result.js");
const { inferOrigin } = require("../workflow-runtime/public.js");
const RADAR_MODEL_BUDGET_WAIT_CODES = Object.freeze([
  "RADAR_MODEL_BUDGET_UNAVAILABLE", "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED", "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED",
  "RADAR_MODEL_BUDGET_CONFLICT"
]);

function createFinancingModelBudgetContextService({ budgetSessions = null, identityResolver = null }) {
  async function prepare(payload, context = {}) {
    try { return await prepareOwned(payload, context); } catch (error) {
      return Result.fail(error, { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", retryable: false });
    }
  }

  async function prepareOwned(payload, context) {
    if (inferOrigin(payload) !== "financing_radar" && payload.origin !== "financing_radar") return Result.ok({ context });
    if (!budgetSessions) return Result.fail("雷达模型预算需要支持执行租约的持久化存储", {
      code: "RADAR_MODEL_BUDGET_UNAVAILABLE", retryable: false
    });
    let task = payload.radarTask;
    const execution = context.executionLease;
    if (task == null && identityResolver && context.jobId && execution?.leaseId && execution.jobId === context.jobId) {
      const resolved = await identityResolver.resolve(execution);
      if (!resolved?.ok) return resolved;
      task = resolved.task;
    }
    if (task?.version !== 1 || !task.taskId || !task.candidateKey || !execution?.leaseId
      || !context.jobId || execution.jobId !== context.jobId || task.attemptId !== context.jobId) {
      return Result.fail("雷达业务任务或执行身份缺失，需要核对任务关联", {
        code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED", retryable: false
      });
    }
    const opened = await budgetSessions.open({ identity: {
      taskId: task.taskId, candidateKey: task.candidateKey,
      jobId: execution.jobId, leaseId: execution.leaseId
    } });
    if (!opened.ok) return opened;
    if (!Number.isSafeInteger(opened.outputTokenLimit) || opened.outputTokenLimit <= 0) {
      return Result.fail("预算账本缺少单次输出上限，需要补齐预算策略", {
        code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false,
        retainedDraftId: opened.candidate?.autoIngestDraftId || ""
      });
    }
    return Result.ok({ context: { ...context, radarBusinessTaskId: task.taskId, modelCallBudget: opened.budget,
      ...(opened.modelArtifactStore ? { modelArtifactStore: opened.modelArtifactStore } : {}),
      ...(opened.lateModelArtifactStore ? { lateModelArtifactStore: opened.lateModelArtifactStore } : {}),
      modelCallOutputTokenLimit: opened.outputTokenLimit } });
  }
  return { prepare };
}

module.exports = { createFinancingModelBudgetContextService, RADAR_MODEL_BUDGET_WAIT_CODES };
