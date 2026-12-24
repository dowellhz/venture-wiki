"use strict";
const { createHash } = require("node:crypto");
const { Result } = require("../../shared/result.js");
const { resolveAutoApprovalQualityProfile, isRadarApprovalQualityProfile } = require("../../entry/public.js");
const { createHistoricalModelBudgetCheckpoint } = require("../../ai/model-execution-public.js");

function resolveIndexBudgetIdentity(binding, execution) {
  if (!execution?.jobId || !execution?.leaseId || !["entry", "source"].includes(binding?.targetKind)
    || !binding.targetId || binding.target?.id !== binding.targetId) return unavailable();
  const base = { jobId: execution.jobId, leaseId: execution.leaseId,
    targetKind: binding.targetKind, targetId: binding.targetId };
  if (binding.candidate) {
    if (!binding.candidate.candidate_key || !binding.candidate.data?.autoIngestTaskId) return unavailable();
    return Result.ok({ identity: { ...base, ownerKind: "radar", candidateKey: binding.candidate.candidate_key,
      taskId: binding.candidate.data.autoIngestTaskId } });
  }
  const profile = resolveAutoApprovalQualityProfile({ draft: binding.target, sources: binding.sources });
  if (isRadarApprovalQualityProfile(profile)) return unavailable();
  return Result.ok({ identity: { ...base, ownerKind: "standalone", taskId: indexBudgetTargetTaskId(binding.targetKind, binding.targetId) } });
}
function indexBudgetTargetTaskId(targetKind, targetId) {
  const digest = createHash("sha256").update(JSON.stringify([targetKind, targetId])).digest("hex");
  return `index-model-task:${digest}`;
}
function initializeStandaloneIndexBudget({ identity, binding, policy, nowMs }) {
  if (identity?.ownerKind !== "standalone") return unavailable();
  return createHistoricalModelBudgetCheckpoint({ taskId: identity.taskId, policy, nowMs,
    actor: "index-budget-migration", historicalDates: [binding.target.createdAt],
    history: { targetKind: identity.targetKind, targetId: identity.targetId, boundJobId: identity.jobId,
      previousIndexStatus: binding.target.vectorIndex?.status || "" } });
}
function unavailable() {
  return Result.fail("索引归属未明确，不能创建独立预算", { code: "INDEX_MODEL_BUDGET_IDENTITY_REQUIRED", retryable: false });
}
module.exports = { resolveIndexBudgetIdentity, initializeStandaloneIndexBudget, indexBudgetTargetTaskId };
