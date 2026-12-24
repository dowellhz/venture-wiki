"use strict";

const { shouldAutoIngestCandidate } = require("./auto-ingest-admission.js");
const { findRadarCompanyEntry } = require("./state.js");
const { Result } = require("../shared/result.js");
const { radarCandidateWorkflowPatch, RADAR_WORKFLOW_EVENTS } = require("../shared/radar-candidate-workflow-state-machine.js");

function buildSchedulingRecoveryPatch(candidate, recovery, config = {}, nowMs = Date.now()) {
  if (!candidate || candidate.autoIngestJobId !== recovery.jobId || candidate.autoIngestEntryId
    || ["published", "archived"].includes(candidate.workflow?.outcome) || candidate.autoIngestStatus === "succeeded") {
    return Result.ok({ superseded: true, patch: null });
  }
  const previous = candidate.schedulingRecovery || {};
  const attempts = Number(previous.attempts || 0) + 1;
  const startedAt = previous.startedAt || recovery.createdAt;
  const maxAttempts = Math.max(1, Number(config.schedulingRecoveryMaxAttempts || 3));
  const maxAgeMs = Math.max(60000, Number(config.schedulingRecoveryMaxAgeMs || 7 * 86400000));
  const exhausted = attempts >= maxAttempts || nowMs - Date.parse(startedAt) >= maxAgeMs;
  const now = new Date(nowMs).toISOString();
  const nextActionAt = exhausted ? "" : new Date(nowMs + Math.max(1000, Number(config.autoIngestRetryDelayMs || 300000))).toISOString();
  const patch = {
    autoIngestStatus: exhausted ? "failed" : "retrying",
    autoIngestDisposition: exhausted ? "scheduling-wait" : "retryable",
    autoIngestFailureCategory: recovery.action,
    autoIngestJobId: "", autoIngestAt: now, autoIngestNextRetryAt: nextActionAt,
    autoIngestError: `${recovery.reason}；调度恢复 ${attempts}/${maxAttempts}${exhausted ? '，等待重试，保留已有产物' : ''}`,
    schedulingRecovery: { ...previous, attempts, startedAt, lastTaskId: recovery.taskId, previousJobId: recovery.jobId, exhausted },
    ...radarCandidateWorkflowPatch(candidate, exhausted
      ? RADAR_WORKFLOW_EVENTS.SCHEDULING_DEFERRED : RADAR_WORKFLOW_EVENTS.RETRY_SCHEDULED,
    { updatedAt: now, blockingCode: exhausted ? "scheduling_budget_exhausted" : recovery.action, nextActionAt })
  };
  return Result.ok({ patch, superseded: false });
}

function canResumeExhaustedScheduling(candidate, entries, config, nowMs = Date.now()) {
  const recovery = candidate.schedulingRecovery;
  if (candidate.workflow?.blockingCode !== "scheduling_budget_exhausted"
    || candidate.workflow.outcome !== "blocked"
    || candidate.autoIngestFailureCategory !== "queue-stalled"
    || !recovery?.exhausted || recovery.resumedAt
    || candidate.autoIngestJobId || candidate.autoIngestDraftId || candidate.entryId || candidate.autoIngestEntryId) return false;
  const discoveredAt = Date.parse(candidate.discoveredAt || "");
  const lookbackDays = Number(config.lookbackDays);
  return lookbackDays > 0 && discoveredAt <= nowMs && nowMs - discoveredAt <= lookbackDays * 86400000
    && shouldAutoIngestCandidate({ ...candidate, autoIngestStatus: "retrying" }, entries, config, findRadarCompanyEntry);
}

function createFinancingJobRecoveryService({ store, audit, nowMs = Date.now }) {
  const enabled = Boolean(store?.isEnabled?.() && store.readRadarJobRecoveries && store.commitRadarJobRecovery);
  async function recover(config = {}) {
    if (!enabled) return;
    if (store.backfillRadarJobRecoveries) await store.backfillRadarJobRecoveries({ limit: 50 });
    for (const item of await store.readRadarJobRecoveries()) {
      try {
        const decision = buildSchedulingRecoveryPatch(item.candidate, item.recovery, config, nowMs());
        const result = await store.commitRadarJobRecovery(item, decision.patch);
        if (!result?.ok) throw new Error(result?.error || "Recovery persistence unavailable");
        await audit.record("financing.radar.recovery.completed", {
          taskId: item.recovery.taskId, candidateKey: item.recovery.candidateKey,
          jobId: item.recovery.jobId, applied: result.applied,
          schedulingAttempts: decision.patch?.schedulingRecovery?.attempts || 0
        });
      } catch (error) {
        await store.deferRadarJobRecovery(item.recovery.taskId, error.message);
        await audit.record("financing.radar.recovery.deferred", {
          taskId: item.recovery.taskId, reason: error.message
        });
      }
    }
  }
  return { recover, enabled };
}

module.exports = { buildSchedulingRecoveryPatch, canResumeExhaustedScheduling, createFinancingJobRecoveryService };
