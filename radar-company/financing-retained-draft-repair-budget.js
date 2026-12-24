"use strict";

function readRetainedDraftRepairBudget(recovery, stage, configuredMaxAttempts = 2) {
  const attempts = recovery?.stageAttempts?.[stage] ?? 0;
  // Legacy counters have no evidence that a higher current configuration was previously granted.
  const initialLimit = attempts > 0 ? Math.min(configuredMaxAttempts, 2) : configuredMaxAttempts;
  const maxAttempts = recovery?.stageLimits?.[stage] ?? initialLimit;
  if (!stage || !Number.isSafeInteger(attempts) || attempts < 0
    || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
    throw Object.assign(new Error("草稿修复预算记录无效，需核对后继续"), {
      code: "RADAR_RETAINED_REPAIR_BUDGET_INVALID", retryable: false
    });
  }
  return { attempts, maxAttempts };
}

async function reserveRetainedDraftRepair({ candidate, recovery, plan, maxAttempts = 2, now, persist }) {
  const budget = readRetainedDraftRepairBudget(recovery, plan.stage, maxAttempts);
  const allowed = budget.attempts < budget.maxAttempts;
  const next = {
    ...recovery, repairPlan: plan,
    status: allowed ? "repair-running" : "retry-exhausted",
    attemptedAt: now(),
    stageAttempts: { ...(recovery?.stageAttempts || {}), [plan.stage]: budget.attempts + Number(allowed) },
    stageLimits: { ...(recovery?.stageLimits || {}), [plan.stage]: budget.maxAttempts }
  };
  const result = await persist(candidate, { autoIngestReviewRecovery: next,
    ...(next.draftId ? { autoIngestDraftId: next.draftId } : {}) });
  if (result === false || result?.ok === false) throw new Error(result?.error || "草稿修复预算保存失败");
  return { allowed, recovery: next };
}

module.exports = { reserveRetainedDraftRepair, readRetainedDraftRepairBudget };
