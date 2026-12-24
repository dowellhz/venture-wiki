"use strict";

const { Result } = require("../shared/result.js");
const { inspectFinancingIngestAttemptBudget } = require("./financing-ingest-attempt-budget.js");
const { resolveFinancingIngestTaskIdentity } = require("./financing-ingest-task-identity.js");
const { isCandidateAutoIngestSuppressed } = require("./auto-ingest-suppression.js");
const { reopenRadarCandidateWorkflowPatch, RADAR_WORKFLOW_EVENTS } = require("../shared/radar-candidate-workflow-state-machine.js");

const TRANSIENT_CODES = new Set(["RADAR_MODEL_BUDGET_UNAVAILABLE", "RADAR_MODEL_BUDGET_CONFLICT"]);
const MAX_RECOVERIES = 3;
const MAX_AGE_MS = 7 * 86400000;
const RETRY_DELAY_MS = 300000;

function planBudgetWaitRecovery(candidate, config = {}, nowMs = Date.now()) {
  const wait = candidate.autoIngestBudgetWait;
  if (candidate.autoIngestDisposition !== "budget-waiting" || candidate.autoIngestStatus !== "failed"
    || !TRANSIENT_CODES.has(wait?.code) || !wait.jobId || wait.jobId !== candidate.autoIngestJobId
    || candidate.autoIngestEntryId || isCandidateAutoIngestSuppressed(candidate)
    || ["published", "archived"].includes(candidate.workflow?.outcome)) {
    return Result.ok({ patch: null });
  }
  const prior = candidate.autoIngestBudgetRecovery;
  const attempts = prior == null ? 0 : prior.attempts;
  const startedAt = prior == null ? wait.updatedAt : prior.startedAt;
  const startMs = Date.parse(startedAt);
  const waitMs = Date.parse(wait.updatedAt);
  if (!Number.isSafeInteger(attempts) || attempts < 0 || !Number.isFinite(startMs)
    || !Number.isFinite(waitMs) || startMs > nowMs || waitMs > nowMs) {
    return Result.fail("预算恢复历史不完整，保留产物等待核对", { code: "RADAR_BUDGET_RECOVERY_UNCERTAIN" });
  }
  if (attempts >= MAX_RECOVERIES || nowMs - startMs >= MAX_AGE_MS || nowMs - waitMs < RETRY_DELAY_MS) {
    return Result.ok({ patch: null });
  }
  const contentBudget = inspectFinancingIngestAttemptBudget(candidate, config);
  if (!contentBudget.ok) return contentBudget;
  const identity = resolveFinancingIngestTaskIdentity(candidate);
  if (!identity.ok) return identity;
  const updatedAt = new Date(nowMs).toISOString();
  return Result.ok({ patch: {
    autoIngestStatus: "retrying", autoIngestDisposition: "budget-retry",
    autoIngestTaskId: identity.taskId, autoIngestJobId: "", autoIngestAt: updatedAt,
    autoIngestNextRetryAt: updatedAt,
    autoIngestBudgetRecovery: { attempts: attempts + 1, maxAttempts: MAX_RECOVERIES,
      startedAt, expiresAt: new Date(startMs + MAX_AGE_MS).toISOString(), previousJobId: wait.jobId,
      code: wait.code, updatedAt },
    ...reopenRadarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.RETRY_SCHEDULED,
      { updatedAt, nextActionAt: updatedAt, blockingCode: "budget_dependency_retry" })
  } });
}

function createFinancingBudgetWaitRecoveryService({ store, audit, nowMs = Date.now }) {
  const enabled = Boolean(store?.isEnabled?.() && store.commitFinancingRadarMutation
    && store.readRadarModelBudget && store.writeRadarModelBudget);
  async function recover(state, config = {}) {
    if (!enabled) return false;
    let changed = false;
    let recoveredCount = 0;
    for (const candidate of state.financingRadar?.candidates || []) {
      if (recoveredCount >= 10) break;
      const planned = planBudgetWaitRecovery(candidate, config, nowMs());
      if (!planned.ok || !planned.patch) continue;
      const result = await store.commitFinancingRadarMutation({
        expectedRadar: { candidates: [candidate] },
        nextRadar: { candidates: [{ ...candidate, ...planned.patch }] },
        requireTerminalBinding: true
      });
      if (!result?.ok) continue;
      recoveredCount += 1;
      changed = true;
      await audit.record("financing.radar.budget_wait.recovery_scheduled", {
        taskId: planned.patch.autoIngestTaskId, previousJobId: candidate.autoIngestJobId,
        attempts: planned.patch.autoIngestBudgetRecovery.attempts
      });
    }
    return changed;
  }
  return { recover };
}

module.exports = { planBudgetWaitRecovery, createFinancingBudgetWaitRecoveryService };
