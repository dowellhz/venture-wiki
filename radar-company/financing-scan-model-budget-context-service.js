"use strict";
const { Result } = require("../shared/result.js");
const { radarScanTaskId } = require("../shared/radar-scan-identity.js");

function createFinancingScanModelBudgetContextService({ budgetSessions }) {
  async function prepare(job) {
    const taskId = radarScanTaskId(job?.id);
    if (!taskId || !job?.leaseId || !budgetSessions) return Result.fail("扫描需要持久化任务租约与模型预算", {
      code: "RADAR_MODEL_BUDGET_UNAVAILABLE", retryable: false
    });
    try {
      const opened = await budgetSessions.open({ identity: { kind: "scan-job", taskId, jobId: job.id, leaseId: job.leaseId } });
      if (!opened?.ok) return opened || Result.fail("扫描预算未确认", { code: "RADAR_MODEL_BUDGET_UNAVAILABLE" });
      if (!Number.isSafeInteger(opened.outputTokenLimit) || opened.outputTokenLimit <= 0) return Result.fail("扫描预算输出上限无效", {
        code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false
      });
      return Result.ok({ context: { radarBusinessTaskId: taskId, modelCallBudget: opened.budget,
        ...(opened.modelArtifactStore ? { modelArtifactStore: opened.modelArtifactStore } : {}),
        ...(opened.lateModelArtifactStore ? { lateModelArtifactStore: opened.lateModelArtifactStore } : {}),
        modelCallOutputTokenLimit: opened.outputTokenLimit } });
    } catch (error) {
      return Result.fail(error, { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", retryable: false });
    }
  }
  return { prepare };
}
module.exports = { createFinancingScanModelBudgetContextService };
