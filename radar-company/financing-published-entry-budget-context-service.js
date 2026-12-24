"use strict";
const { Result } = require("../shared/result.js");
const { resolveAutoApprovalQualityProfile } = require("../shared/entry-auto-approval-quality-profile.js");

function createFinancingPublishedEntryBudgetContextService({ readBinding, budgetSessions, kind }) {
  if (!["classification-job", "fact-audit-job", "remediation-job", "relation-projection", "ceo-recovery-job", "person-enrichment-job"].includes(kind)) throw new TypeError("Unsupported published entry budget kind");
  async function prepare(job, context = {}) {
    try {
      const execution = context.executionLease;
      if (!budgetSessions || typeof readBinding !== "function" || !execution?.leaseId
        || execution.jobId !== job.id || !job.payload?.entryId) return unavailable();
      const binding = await readBinding({ ...execution, entryId: job.payload.entryId });
      if (!binding?.ok) return binding || unavailable();
      if (!binding.candidate) {
        if (!["classification-job", "relation-projection", "person-enrichment-job"].includes(kind)
          || resolveAutoApprovalQualityProfile({ draft: binding.entry, sources: binding.sources }) === "financing_radar") {
          return Result.fail("雷达公司缺少精确候选关联，保留正文并核对发布后预算身份", { code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED" });
        }
        return Result.ok({ context });
      }
      const identity = { ...execution, kind, entryId: job.payload.entryId,
        candidateKey: binding.candidate.storageKey, taskId: binding.candidate.autoIngestTaskId };
      const opened = await budgetSessions.open({ identity });
      if (!opened.ok) return opened;
      if (!Number.isSafeInteger(opened.outputTokenLimit) || opened.outputTokenLimit <= 0) return unavailable();
      return Result.ok({ context: { ...context, radarBusinessTaskId: identity.taskId,
        modelCallBudget: opened.budget, ...(opened.modelArtifactStore ? { modelArtifactStore: opened.modelArtifactStore } : {}),
        ...(opened.lateModelArtifactStore ? { lateModelArtifactStore: opened.lateModelArtifactStore } : {}),
        modelCallOutputTokenLimit: opened.outputTokenLimit,
        ...(kind === "relation-projection" ? { modelCallOperationBudgets: {
          content_relation_extraction: { maxCalls: 3, priorCalls: 0 }
        } } : {}) } });
    } catch (error) {
      return Result.fail(error, { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", retryable: false });
    }
  }
  return { prepare };
}

function unavailable() {
  return Result.fail("发布后任务需要持久化执行身份和原业务预算", { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", retryable: false });
}
module.exports = { createFinancingPublishedEntryBudgetContextService };
