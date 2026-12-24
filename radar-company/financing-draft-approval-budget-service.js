"use strict";
const { Result } = require("../shared/result.js");
const { throwIfAborted } = require("../shared/retry.js");
const { resolveAutoApprovalQualityProfile } = require("../shared/entry-auto-approval-quality-profile.js");

function createFinancingDraftApprovalBudgetService({ store, coordinator, prepareBudget }) {
  async function run(draftId, operation) {
    let claim = null;
    let result;
    try {
      const binding = await store.readRadarDraftApprovalBinding(draftId);
      if (!binding?.ok) return binding || unavailable();
      if (!binding.candidate) {
        if (resolveAutoApprovalQualityProfile({ draft: binding.draft }) === "financing_radar") {
          return Result.fail("雷达草稿缺少精确候选关联，保留正文并核对身份", { code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED" });
        }
        return await operation({});
      }
      if (!coordinator?.isDurable?.()) return unavailable();
      const owned = await coordinator.claimCandidate(binding.candidate, "review_retained_draft");
      if (!owned.ok || !owned.claimed) return Result.fail(owned.error || "候选正在执行或不满足复审条件", { code: "RADAR_DRAFT_REVIEW_BUSY" });
      claim = owned.claim;
      if (claim.candidate.autoIngestDraftId !== draftId) throw new Error("草稿关联已变化");
      const checkpointed = await coordinator.checkpointCandidate(claim, {
        step: "reviewing_draft", draftId, draftRevision: binding.draftRevision
      });
      if (!checkpointed.ok) throw new Error(checkpointed.error);
      claim = checkpointed.claim;
      const prepared = await prepareBudget(claim);
      claim = prepared.claim || claim;
      if (prepared.ok) {
        const controller = new AbortController();
        const execution = { executionContext: prepared.context,
          candidateExecution: { ...claim.work, taskId: claim.candidate.autoIngestTaskId, draftRevision: binding.draftRevision } };
        const signal = prepared.context.signal
          ? AbortSignal.any([prepared.context.signal, controller.signal]) : controller.signal;
        execution.executionContext.signal = signal;
        execution.executionContext.checkpointData = structuredClone(claim.work.checkpoint?.reviewStages || {});
        let pendingCheckpoint = Promise.resolve();
        execution.executionContext.checkpoint = patch => {
          const snapshot = structuredClone(patch);
          const savedCheckpoint = pendingCheckpoint.then(async () => {
            throwIfAborted(signal);
            try {
              const next = { ...execution.executionContext.checkpointData, ...snapshot };
              const saved = await coordinator.checkpointCandidate(claim, { reviewStages: next });
              if (!saved.ok) throw new Error(saved.error || "复审 checkpoint 保存未确认");
              claim = saved.claim;
              throwIfAborted(signal);
              // Work checkpoint writes advance candidate version; reopen the same ledger under that version.
              const refreshed = await prepareBudget(claim);
              claim = refreshed.claim || claim;
              if (!refreshed.ok) throw new Error(refreshed.error || "复审预算所有权刷新失败");
              throwIfAborted(signal);
              Object.assign(execution.executionContext, refreshed.context, { checkpointData: next, signal });
              Object.assign(execution.candidateExecution, claim.work);
              return { ok: true };
            } catch (error) {
              controller.abort(error);
              throw error;
            }
          });
          pendingCheckpoint = savedCheckpoint;
          return savedCheckpoint;
        };
        throwIfAborted(signal);
        result = await operation(execution);
      } else result = Result.fail(prepared.error, { code: prepared.code, draftId, retryable: false });
    } catch (error) {
      result = Result.fail(error, { code: "RADAR_DRAFT_REVIEW_FAILED", retryable: false });
    }
    // Successful publication consumes the candidate lease atomically in its commit.
    if (claim && !(result?.ok && result.entryId)) {
      const released = await coordinator.releaseCandidate(claim, { outcome: "review_waiting", checkpoint: {
        step: "review_waiting", error: result?.error || "审批未完成"
      } });
      if (!released.ok) return Result.fail(released.error, { code: "RADAR_DRAFT_REVIEW_RELEASE_FAILED", result });
    }
    return result;
  }
  return { run };
}

function unavailable() {
  return Result.fail("草稿复审需要持久化候选租约与预算", { code: "RADAR_MODEL_BUDGET_UNAVAILABLE" });
}

module.exports = { createFinancingDraftApprovalBudgetService };
