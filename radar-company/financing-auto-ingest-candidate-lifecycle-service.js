"use strict";

const { canResumeExhaustedScheduling } = require("./financing-job-recovery-service.js");
const { describeError } = require("./auto-ingest-utils.js");
const { resolveFinancingIngestTaskIdentity } = require("./financing-ingest-task-identity.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

function createFinancingAutoIngestCandidateLifecycleService(deps = {}) {
  const id = deps.id;
  const identityService = deps.identityService;
  const markCandidateAutoIngest = deps.markCandidateAutoIngest;
  const trigger = deps.trigger;
  const failureService = deps.failureService;
  const reconciler = deps.reconciler;
  const audit = deps.audit;
  const workCoordinator = deps.workCoordinator;

  async function enqueueCandidate(candidate, config, { resumeScheduling = false, entries = [] } = {}) {
    const claimed = await workCoordinator.claimCandidate(candidate, "enqueue_ingest", {
      leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
    });
    if (!claimed.ok) {
      await recordWorkFailure("claim", candidate, claimed.error);
      return { skipped: true, reason: "candidate-work-claim-failed" };
    }
    if (!claimed.claimed) return { skipped: true, reason: "candidate-work-claimed-by-other" };
    let activeClaim = claimed.claim;
    if (resumeScheduling && !canResumeExhaustedScheduling(activeClaim.candidate, entries, config)) {
      await workCoordinator.releaseCandidate(activeClaim, { outcome: "scheduling_resume_no_longer_due" });
      return { skipped: true, reason: "scheduling-resume-no-longer-due" };
    }
    const jobId = id("job_financing_radar");
    const checkpointed = await workCoordinator.checkpointCandidate(activeClaim, {
      step: "preparing_identity",
      jobId,
      updatedAt: new Date().toISOString()
    }, {
      leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
    });
    if (!checkpointed.ok) {
      await recordWorkFailure("checkpoint", candidate, checkpointed.error);
      return { skipped: true, reason: "candidate-work-lease-lost" };
    }
    activeClaim = checkpointed.claim;
    const result = await executeClaimedCandidate(activeClaim.candidate || candidate, config, jobId, resumeScheduling);
    const released = await workCoordinator.releaseCandidate(activeClaim, {
      status: "completed",
      outcome: result.outcome,
      checkpoint: {
        step: "completed",
        jobId: result.jobId || jobId,
        outcome: result.outcome,
        error: result.error || "",
        completedAt: new Date().toISOString()
      }
    });
    if (!released.ok) await recordWorkFailure("release", candidate, released.error);
    return result;
  }

  async function executeClaimedCandidate(candidate, config, jobId, resumeScheduling) {
    let preparedCandidate = candidate;
    try {
      const taskIdentity = resolveFinancingIngestTaskIdentity(candidate);
      if (!taskIdentity.ok) throw Object.assign(new Error(taskIdentity.error), { code: taskIdentity.code });
      const identityResult = await identityService.prepareCandidate(candidate, config);
      preparedCandidate = identityResult.ok ? identityResult.candidate : candidate;
      await markCandidateAutoIngest(preparedCandidate, {
        autoIngestStatus: "running",
        autoIngestAt: new Date().toISOString(),
        autoIngestJobId: jobId,
        ...(resumeScheduling ? {
          schedulingRecovery: { ...candidate.schedulingRecovery, resumedAt: new Date().toISOString() }
        } : {}),
        autoIngestTaskId: taskIdentity.taskId,
        autoIngestError: "",
        autoIngestNextRetryAt: "",
        autoIngestReviewRecovery: null,
        autoIngestBudgetWait: null,
        ...radarCandidateWorkflowPatch(preparedCandidate, RADAR_WORKFLOW_EVENTS.INGEST_QUEUED)
      });
      // The marker confirms persistence first; local adapters do not mutate the input.
      preparedCandidate.autoIngestTaskId = taskIdentity.taskId;
      const ingestResult = await trigger.triggerIngestPipeline(preparedCandidate, config, jobId);
      const handled = await handleDeferredOrQueued(preparedCandidate, ingestResult, jobId);
      if (handled) return handled;
      if (!ingestResult.ok || !ingestResult.autoApproved) {
        throw new Error(ingestResult.error || "入库未完成自动发布");
      }
      await markImmediateSuccess(preparedCandidate, ingestResult, config, jobId);
      return { outcome: "published", jobId: ingestResult.jobId || jobId };
    } catch (error) {
      if (error?.code === "RADAR_CANDIDATE_WRITE_CONFLICT") {
        await recordWorkFailure("update", preparedCandidate, error.message);
        return { outcome: "superseded", skipped: true, reason: "candidate-write-conflict", jobId };
      }
      const reason = describeError(error);
      const retry = await failureService.handleCandidateAutoIngestFailure(preparedCandidate, reason, config);
      await audit.record("financing.radar.auto_ingest.failure", {
        actor: "融资雷达后台",
        companyName: preparedCandidate.companyName,
        sourceUrl: preparedCandidate.sourceUrl,
        reason,
        retry
      });
      return {
        outcome: retry?.recovery === "retained-draft"
          ? "draft_recoverable"
          : (retry?.status === "failed" ? "terminal_failed" : "retry_scheduled"),
        jobId,
        error: reason
      };
    }
  }

  async function handleDeferredOrQueued(candidate, ingestResult, jobId) {
    if (ingestResult.deferred) {
      await markCandidateAutoIngest(candidate, {
        autoIngestStatus: "",
        autoIngestJobId: "",
        autoIngestError: ingestResult.reason || "雷达入库队列已满，稍后自动入队。",
        autoIngestNextRetryAt: "",
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.EVIDENCE_READY)
      });
      await audit.record("financing.radar.auto_ingest.deferred", {
        actor: "融资雷达后台",
        companyName: candidate.companyName,
        sourceUrl: candidate.sourceUrl,
        reason: ingestResult.reason || ""
      });
      return { outcome: "deferred", jobId: "" };
    }
    if (ingestResult.queued
      || (ingestResult.accepted && ["queued", "running"].includes(String(ingestResult.status || "")))) {
      await markCandidateAutoIngest(candidate, {
        autoIngestStatus: "running",
        autoIngestAt: new Date().toISOString(),
        autoIngestJobId: ingestResult.jobId || jobId,
        autoIngestError: "",
        autoIngestNextRetryAt: "",
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.INGEST_QUEUED)
      });
      await audit.record("financing.radar.auto_ingest.queued", {
        actor: "融资雷达后台",
        companyName: candidate.companyName,
        jobId: ingestResult.jobId || jobId,
        sourceUrl: candidate.sourceUrl
      });
      return { outcome: "queued", jobId: ingestResult.jobId || jobId };
    }
    return null;
  }

  async function recordWorkFailure(step, candidate, error) {
    await audit.record("financing.radar.candidate_work.failure", {
      actor: "融资雷达后台",
      step,
      companyName: candidate.companyName || "",
      candidateId: candidate.id || "",
      reason: error || ""
    });
  }

  async function markImmediateSuccess(candidate, ingestResult, config, jobId) {
    let notifyResult = null;
    if (config.feishuNotifyEnabled) {
      notifyResult = await reconciler.notifyRadarJobFeishuOnce(candidate, ingestResult, config);
    }
    await markCandidateAutoIngest(candidate, {
      autoIngestStatus: "succeeded",
      autoIngestDisposition: "",
      autoIngestFailureCategory: "",
      autoIngestAt: new Date().toISOString(),
      autoIngestEntryId: ingestResult.entryId || "",
      autoIngestJobId: ingestResult.jobId || jobId,
      autoIngestError: "",
      autoIngestNextRetryAt: "",
      feishuNotifiedAt: notifyResult?.deliveryStatus === "notified" || notifyResult?.alreadyNotified ? new Date().toISOString() : "",
      feishuNotifyResult: notifyResult,
      ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.PUBLISHED)
    });
    await audit.record("financing.radar.auto_ingest.success", {
      actor: "融资雷达后台",
      companyName: candidate.companyName,
      entryId: ingestResult.entryId || "",
      sourceUrl: candidate.sourceUrl,
      feishuSent: notifyResult?.sent || 0,
      feishuFailed: notifyResult?.failed || 0
    });
  }

  return { enqueueCandidate };
}

module.exports = { createFinancingAutoIngestCandidateLifecycleService };
