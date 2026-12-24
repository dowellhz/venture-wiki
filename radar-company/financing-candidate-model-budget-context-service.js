"use strict";

const { Result } = require("../shared/result.js");
const { resolveFinancingIngestTaskIdentity } = require("./financing-ingest-task-identity.js");

function createFinancingCandidateModelBudgetContextService({ store, budgetSessions }) {
  async function prepare(claim) {
    let currentClaim = claim;
    try {
      if (!budgetSessions || !store?.bindRadarCandidateModelBudgetIdentity || !claim?.work) return unavailable(currentClaim);
      const identity = resolveFinancingIngestTaskIdentity(claim.candidate);
      if (!identity.ok) return Result.fail(identity.error, { code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED", claim });
      const bound = await store.bindRadarCandidateModelBudgetIdentity(claim.work, claim.candidate, identity.taskId);
      if (!bound?.ok) return bound ? Result.fail(bound.error, { code: bound.code, claim }) : unavailable(claim);
      currentClaim = bound.claim;
      const opened = await budgetSessions.open({ identity: { kind: "candidate-work", taskId: identity.taskId,
        candidateKey: currentClaim.work.candidateKey, leaseId: currentClaim.work.leaseId, version: currentClaim.work.version } });
      if (!opened?.ok) return opened ? Result.fail(opened.error, { code: opened.code, claim: currentClaim }) : unavailable(currentClaim);
      if (!Number.isSafeInteger(opened.outputTokenLimit) || opened.outputTokenLimit <= 0) return Result.fail("预算输出上限无效", {
        code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", claim: currentClaim
      });
      return Result.ok({ claim: currentClaim, context: { radarBusinessTaskId: identity.taskId,
        modelCallBudget: opened.budget, ...(opened.modelArtifactStore ? { modelArtifactStore: opened.modelArtifactStore } : {}),
        ...(opened.lateModelArtifactStore ? { lateModelArtifactStore: opened.lateModelArtifactStore } : {}),
        modelCallOutputTokenLimit: opened.outputTokenLimit } });
    } catch (error) {
      return Result.fail(error, { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", claim: currentClaim, retryable: false });
    }
  }
  return { prepare };
}

function unavailable(claim) {
  return Result.fail("候选模型调用需要持久化租约与预算存储", { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", claim, retryable: false });
}

module.exports = { createFinancingCandidateModelBudgetContextService };
