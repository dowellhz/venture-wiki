"use strict";
const { performance } = require("node:perf_hooks");
const { settleManualEvidenceTimeBudget } = require("./manual-evidence-time-budget.js");
const { reserveManualEvidenceRecovery, isManualEvidenceRecoveryBlocked } = require("./manual-evidence-recovery-policy.js");
const { Result } = require("../shared/result.js");
const { throwIfAborted, signalWithTimeout } = require("../storage/jobs/job-abort.js");
const { candidateSourceCheckpointPatch, MANUAL_EVIDENCE_WORK_PURPOSE } = require("../shared/radar-candidate-source-checkpoint.js");

function createManualEvidenceWorkService({ store, coordinator, prepareBudget, createLeaseMonitor, prepareTimeBudget, createTimeLimit = signalWithTimeout, now = Date.now, monotonicNow = () => performance.now() }) {
  async function run(candidateId, operation, execution = {}) {
    if (!coordinator?.isDurable?.() || !store?.readFinancingRadarState || !prepareBudget) {
      return Result.fail("补充证据需要持久化候选租约和预算", { code: "RADAR_MANUAL_EVIDENCE_UNAVAILABLE" });
    }
    let claim, outcome, recoveryUrls, recoveryMode, leaseMonitor, timeLimit, reservedTime, activeStartedAt, settledTime;
    const controller = new AbortController();
    let signal = execution.signal ? AbortSignal.any([execution.signal, controller.signal]) : controller.signal;
    try {
      throwIfAborted(signal);
      const state = await store.readFinancingRadarState();
      const matches = (state?.candidates || []).filter(candidate => candidate.id === candidateId);
      if (!candidateId || matches.length !== 1) return Result.fail("候选不存在或身份不唯一", { code: "RADAR_CANDIDATE_IDENTITY_REQUIRED" });
      const owned = await coordinator.claimCandidate(matches[0], MANUAL_EVIDENCE_WORK_PURPOSE);
      if (!owned.ok || !owned.claimed) return Result.fail(owned.error || "候选正在执行、等待调度或已进入终态", { code: "RADAR_MANUAL_EVIDENCE_BUSY" });
      claim = owned.claim;
      leaseMonitor = createLeaseMonitor?.({ getClaim: () => claim, onLost: error => controller.abort(error) });
      await leaseMonitor?.check();
      throwIfAborted(signal);
      if (execution.resumeManualEvidence) {
        const reserved = reserveManualEvidenceRecovery(claim.work.checkpoint, now());
        if (!reserved.ok) throw Object.assign(new Error(reserved.error), { code: reserved.code });
        if (reserved.mode === "reevaluate" && ["ref", "digest", "byteSize"].some(key => reserved.sourceSnapshot?.[key] !== claim.candidate.sourceTextSnapshot?.[key])) {
          throw Object.assign(new Error("重新评估请求的来源版本已变化"), { code: "RADAR_EVIDENCE_RECOVERY_NOT_DUE" });
        }
        const saved = await coordinator.checkpointCandidate(claim, { manualEvidenceRecovery: reserved.recovery });
        if (!saved.ok) throw new Error(saved.error || "恢复次数预留未确认");
        claim = saved.claim;
        recoveryUrls = reserved.urls;
        recoveryMode = reserved.mode;
      }
      if (prepareTimeBudget) {
        const time = await prepareTimeBudget(claim);
        if (!time.ok) throw Object.assign(new Error(time.error), { code: time.code });
        const saved = await coordinator.checkpointCandidate(claim, { manualEvidenceTimeBudget: time.budget });
        if (!saved.ok) throw new Error(saved.error || "执行时间预算保存未确认");
        claim = saved.claim;
        reservedTime = time.budget;
        activeStartedAt = monotonicNow();
        timeLimit = createTimeLimit(null, time.remainingMs);
        signal = AbortSignal.any([signal, timeLimit.signal]);
        throwIfAborted(signal);
      }
      async function persistEvidenceProgress(candidate, progress, retainOnly = false) {
        try {
          if (!retainOnly) throwIfAborted(signal);
          const selected = candidate ? candidateSourceCheckpointPatch(candidate) : null;
          if (selected && !selected.ok) throw new Error(selected.error);
          const saved = await coordinator.checkpointCandidate(claim, { manualEvidenceProgress: progress,
            manualEvidenceRequest: { mode: "supplement", urls: progress.urls },
            manualEvidence: { stage: "fetching", sourceSnapshot: selected?.patch.sourceTextSnapshot || claim.candidate.sourceTextSnapshot || null }
          }, selected ? { candidateSourcePatch: selected.patch } : {});
          if (!saved.ok) {
            const failure = new Error(saved.error || "抓取阶段保存未确认");
            if (selected && store.retainManualEvidenceSource) {
              try {
                const retained = await store.retainManualEvidenceSource(claim.work, selected.patch, failure.message);
                if (retained.ok) failure.retentionReceipt = retained.receipt;
                else failure.retentionError = retained.error;
              } catch (error) { failure.retentionError = error.message || String(error); }
            }
            throw failure;
          }
          claim = saved.claim;
          return Result.ok();
        } catch (error) { controller.abort(error); throw error; }
      }
      const context = { signal, getEvidenceRetentionIdentity: () => ({ candidateKey: claim.work.candidateKey, leaseId: claim.work.leaseId, version: claim.work.version }), manualEvidenceRecoveryUrls: recoveryUrls, manualEvidenceRecoveryMode: recoveryMode,
        manualEvidenceFetchBudget: claim.work.checkpoint?.manualEvidenceProgress?.fetchBudget,
        manualEvidenceFetchHistoryRequired: Boolean(claim.work.checkpoint?.manualEvidenceProgress),
        manualEvidenceProgress: claim.work.checkpoint?.manualEvidence?.stage === "evaluated" ? null : claim.work.checkpoint?.manualEvidenceProgress,
        persistReevaluationRequest: async () => {
          throwIfAborted(signal);
          const saved = await coordinator.checkpointCandidate(claim, {
            manualEvidenceRequest: { mode: "reevaluate", sourceSnapshot: claim.candidate.sourceTextSnapshot || null },
            manualEvidence: { stage: "requested", sourceSnapshot: claim.candidate.sourceTextSnapshot || null }
          });
          if (!saved.ok) throw new Error(saved.error || "重评请求保存未确认");
          claim = saved.claim;
          return Result.ok();
        },
        persistEvidenceProgress,
        persistRetainedEvidenceProgress: (candidate, progress) => persistEvidenceProgress(candidate, progress, true),
        persistPreparedEvidence: async candidate => {
        try {
          throwIfAborted(signal);
          const selected = candidateSourceCheckpointPatch(candidate);
          if (!selected.ok) throw Object.assign(new Error(selected.error), { code: selected.code });
          const saved = await coordinator.checkpointCandidate(claim, { manualEvidence: {
            stage: "sources_saved", sourceSnapshot: selected.patch.sourceTextSnapshot
          } }, { candidateSourcePatch: selected.patch });
          if (!saved.ok) throw new Error(saved.error || "来源阶段保存未确认");
          claim = saved.claim;
          if (claim.candidate.sourceTextRef !== selected.patch.sourceTextRef) throw new Error("来源阶段回读不一致");
          const prepared = await prepareBudget(claim);
          claim = prepared.claim || claim;
          if (!prepared.ok) throw Object.assign(new Error(prepared.error), { code: prepared.code });
          if (!prepared.context?.modelCallBudget || !prepared.context.radarBusinessTaskId) throw new Error("原业务预算上下文缺失");
          if (claim.candidate.manualEvidenceEvaluation && claim.candidate.manualEvidenceBudgetTaskId !== prepared.context.radarBusinessTaskId) {
            throw Object.assign(new Error("历史手工评估用量尚未核验，已保留补充来源"), { code: "RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED" });
          }
          Object.assign(context, prepared.context, { signal });
          throwIfAborted(signal);
          return Result.ok();
        } catch (error) { controller.abort(error); throw error; }
      } };
      outcome = await operation(claim.candidate, context);
      throwIfAborted(signal);
      if (outcome?.ok && !context.modelCallBudget) throw new Error("证据评估缺少来源阶段确认与原预算");
    } catch (error) {
      outcome = Result.fail(timeLimit?.timedOut() ? "本次证据执行时间已达上限，已保存来源保持可用" : error, { code: timeLimit?.timedOut() ? "RADAR_EVIDENCE_TIME_ATTEMPT_EXHAUSTED" : error.code || signal.reason?.code || controller.signal.reason?.code || "RADAR_MANUAL_EVIDENCE_FAILED", candidateId, retryable: false,
        ...(error.retentionReceipt ? { retentionReceipt: error.retentionReceipt } : {}),
        ...(error.retentionError ? { retentionWarning: String(error.retentionError).slice(0, 500) } : {}),
        ...(error.preparedEvidence?.candidate?.sourceTextSnapshot ? { retainedSource: error.preparedEvidence.candidate.sourceTextSnapshot } : {}) });
    } finally {
      timeLimit?.clear();
      if (reservedTime) {
        const settled = settleManualEvidenceTimeBudget(reservedTime, claim.work.leaseId, monotonicNow() - activeStartedAt);
        if (settled.ok) settledTime = settled.budget;
      }
      await leaseMonitor?.stop();
    }
    return finalizeManualEvidenceWork({ claim, outcome, settledTime, coordinator, now, candidateId });
  }
  return { run };
}

async function finalizeManualEvidenceWork({ claim, outcome, settledTime, coordinator, now, candidateId }) {
  if (!claim) return outcome;
  if (outcome?.code === "RADAR_EVIDENCE_RECOVERY_NOT_DUE") {
    const released = await coordinator.releaseCandidate(claim, { status: "completed", outcome: "manual_evidence_recovery_skipped" });
    return released.ok ? outcome : Result.fail(released.error, { code: "RADAR_MANUAL_EVIDENCE_RELEASE_FAILED" });
  }
  if (outcome?.code === "RADAR_EVIDENCE_TIME_ATTEMPT_EXHAUSTED" && settledTime?.chargedMs >= settledTime?.limitMs) {
    outcome.code = "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED";
  }
  const evaluationFailed = outcome?.evaluation?.status === "failed";
  const evaluated = outcome?.ok && !evaluationFailed;
  const failureCode = outcome?.code || (evaluationFailed ? outcome.evaluation.code : "") || "";
  const receipt = outcome?.ok ? {
    version: 1, id: `${claim.work.leaseId}:${claim.work.version}`, candidateId,
    taskId: claim.candidate.autoIngestTaskId,
    mode: claim.work.checkpoint?.manualEvidenceRequest?.mode || "unknown",
    committedAt: new Date(now()).toISOString(),
    outcome: evaluationFailed ? "saved_evaluation_failed" : outcome.ready ? "ready_for_ingest" : "saved_waiting_evidence",
    evaluationStatus: outcome.evaluation?.status || "unknown",
    sourceSnapshot: outcome.candidate?.sourceTextSnapshot || claim.candidate.sourceTextSnapshot || null,
    sourceCount: outcome.pages?.length || 0, failureCount: outcome.failures?.length || 0
  } : null;
  const released = await coordinator.releaseCandidate(claim, {
    status: evaluated ? "completed" : "waiting",
    outcome: evaluated ? "manual_evidence_evaluated" : "manual_evidence_waiting",
    ...(outcome?.ok ? { candidatePatch: { ...outcome.candidate, autoIngestTaskId: claim.candidate.autoIngestTaskId,
      manualEvidenceBudgetTaskId: claim.candidate.autoIngestTaskId, manualEvidenceReceipt: receipt } } : {}),
    checkpoint: {
      ...(settledTime ? { manualEvidenceTimeBudget: settledTime } : {}),
      ...(!evaluated && isManualEvidenceRecoveryBlocked(failureCode)
        ? { manualEvidenceRecovery: { attempts: 0, nextAttemptAt: 0, ...claim.work.checkpoint?.manualEvidenceRecovery, blocked: true } } : {}),
      ...(receipt && claim.work.checkpoint?.manualEvidenceProgress ? { manualEvidenceProgress: {
        ...claim.work.checkpoint.manualEvidenceProgress, sourceSnapshot: receipt.sourceSnapshot
      } } : {}),
      ...(receipt?.mode === "reevaluate" ? { manualEvidenceRequest: {
        ...claim.work.checkpoint.manualEvidenceRequest, sourceSnapshot: receipt.sourceSnapshot
      } } : {}),
      manualEvidence: { stage: evaluated ? "evaluated" : "waiting",
      sourceSnapshot: receipt?.sourceSnapshot || claim.candidate.sourceTextSnapshot || null,
      error: outcome?.error || (evaluationFailed ? outcome.evaluation.error : "") || "",
      code: failureCode, ...(outcome?.retentionWarning ? { retentionWarning: outcome.retentionWarning } : {}),
      ...(receipt ? { receipt } : {}) }
    }
  });
  if (!released.ok) return Result.fail(released.error, { code: "RADAR_MANUAL_EVIDENCE_RELEASE_FAILED", candidateId,
    retryable: false, ...(outcome?.retentionReceipt ? { retentionReceipt: outcome.retentionReceipt } : {}) });
  return receipt ? { ...outcome, receipt } : outcome;
}
module.exports = { createManualEvidenceWorkService };
