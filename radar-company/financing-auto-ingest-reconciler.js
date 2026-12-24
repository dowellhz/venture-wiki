"use strict";

const { evaluateCompanyPublishGate } = require("../company/public.js");
const { candidateKey, describeError } = require("./auto-ingest-utils.js");
const {
  RADAR_FAILURE_CODES,
  classifyRadarAutoIngestFailure
} = require("./auto-ingest-errors.js");
const {
  createRadarAutoIngestNotificationService
} = require("./financing-auto-ingest-notification-service.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");
const {
  isAutomaticallyRecoverableFinancingGate
} = require("./financing-draft-recovery-policy.js");
const {
  createFinancingPostGenerationRoutingCoordinator
} = require("./financing-post-generation-routing-coordinator.js");

function createRadarAutoIngestReconciler(deps = {}) {
  const jobStore = deps.jobStore;
  const readReconciledState = deps.readReconciledState;
  const writeRadarState = deps.writeRadarState;
  const markCandidateAutoIngest = deps.markCandidateAutoIngest;
  const failureService = deps.failureService;
  const audit = deps.audit;
  const log = deps.log || (() => {});
  const readDraftById = deps.readDraftById;
  const postGenerationRoutingService = deps.postGenerationRoutingService;
  const approveRetainedDraft = deps.approveRetainedDraft;
  const routingCoordinator = createFinancingPostGenerationRoutingCoordinator({
    workCoordinator: deps.workCoordinator,
    routingService: postGenerationRoutingService,
    failureService,
    audit
  });
  const notificationService = createRadarAutoIngestNotificationService({
    ...deps,
    jobStore,
    readReconciledState,
    writeRadarState,
    audit,
    normalizeCompletedIngestResult
  });
  const { notifyCompletedRadarJobs, notifyRadarJobFeishuOnce, safeNotify } = notificationService;
  async function reconcileCompletedRadarIngestJobs(config) {
    const notifiedJobs = await notifyCompletedRadarJobs(config);
    const state = await readReconciledState();
    const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
    const pendingCandidates = candidates.filter((candidate) => (
      candidate.autoIngestStatus === "running" && candidate.autoIngestJobId && !candidate.autoIngestEntryId
    ));
    if (!pendingCandidates.length) return { completed: notifiedJobs.completed, failed: notifiedJobs.failed };
    const pendingJobIds = pendingCandidates.map((candidate) => String(candidate.autoIngestJobId || "")).filter(Boolean);
    const jobsById = new Map((await jobStore.readIngestJobSummaries({ ids: pendingJobIds, limit: pendingJobIds.length || 1 }))
      .map((job) => [String(job?.id || ""), job]));
    let completed = notifiedJobs.completed;
    let failed = notifiedJobs.failed;
    for (const candidate of pendingCandidates) {
      const outcome = await reconcileCandidateJob(candidate, jobsById.get(String(candidate.autoIngestJobId || "")), config);
      completed += outcome.completed;
      failed += outcome.failed;
    }
    if (completed || failed) log(`reconciled completed radar ingest jobs completed=${completed} failed=${failed}`);
    return { completed, failed };
  }
  async function reconcileCandidateJob(candidate, job, config) {
    const jobId = String(candidate.autoIngestJobId || "");
    if (!job || (job.status === "cancelled" && job.checkpoint?.radarRecovery)) return { completed: 0, failed: 0 };
    if (["queued", "running"].includes(String(job.status || ""))) {
      await clearActiveCandidateRetryState(candidate, job);
      return { completed: 0, failed: 0 };
    }
    const failedJob = job.status !== "completed"
      ? await jobStore.readIngestJob?.(jobId, { hydrateResult: true }) || job : null;
    try {
      if (job.status === "completed") {
        const published = await markCompletedCandidate(candidate, await jobStore.readIngestJob(jobId, { hydrateResult: true }) || job, config);
        if (published === "deferred") return { completed: 0, failed: 0 };
        return published ? { completed: 1, failed: 0 } : { completed: 0, failed: 1 };
      }
      await markFailedCandidate(candidate, failedJob.error || `入库任务 ${job.status || "未完成"}`, config, jobId,
        { code: failedJob.result?.code });
    } catch (error) {
      await markFailedCandidate(candidate, describeError(error), config, jobId);
    }
    return { completed: 0, failed: 1 };
  }

  async function clearActiveCandidateRetryState(candidate, job) {
    const jobId = String(job?.id || candidate.autoIngestJobId || "");
    const workflowEvent = job?.status === "running"
      ? RADAR_WORKFLOW_EVENTS.INGEST_STARTED
      : RADAR_WORKFLOW_EVENTS.INGEST_QUEUED;
    const targetStage = job?.status === "running" ? "generating" : "ingest_queued";
    if (!candidate.autoIngestNextRetryAt
      && !candidate.autoIngestReviewRecovery
      && candidate.workflow?.stage === targetStage) return;
    await markCandidateAutoIngest(candidate, {
      autoIngestNextRetryAt: "",
      autoIngestReviewRecovery: null,
      ...radarCandidateWorkflowPatch(candidate, workflowEvent)
    });
    await audit.record("financing.radar.auto_ingest.runtime_state_cleaned", {
      actor: "融资雷达后台",
      candidateId: candidate.id || "",
      companyName: candidate.companyName || "",
      jobId
    });
  }

  async function markCompletedCandidate(candidate, completedJob, config) {
    const jobId = String(candidate.autoIngestJobId || "");
    const ingestResult = normalizeCompletedIngestResult(completedJob.result, jobId);
    if (!ingestResult.ok || !ingestResult.autoApproved || !ingestResult.entryId) {
      let retainedDraftApproval = null;
      let retainedDraftId = ingestResult.draftId;
      if (ingestResult.draftId) {
        const retainedDraft = await resolvePreferredRetainedDraft({
          candidate,
          nextDraftId: ingestResult.draftId,
          readDraftById,
          audit
        });
        if (candidate.autoIngestDraftId !== retainedDraft.draftId || candidate.autoIngestJobId !== jobId) {
          await markCandidateAutoIngest(candidate, {
            autoIngestDraftId: retainedDraft.draftId,
            autoIngestJobId: jobId
          });
        }
        retainedDraftId = retainedDraft.draftId;
      }
      if (retainedDraftId && typeof postGenerationRoutingService?.routeRetainedDraftCandidate === "function") {
        const routed = await routingCoordinator.route(candidate, { draftId: retainedDraftId, jobId }, config);
        if (routed.deferred) return "deferred";
        candidate = routed.candidate;
        const routing = routed.routing;
        if (routing?.routed) return true;
        if (routing?.disposition === "domestic" && typeof approveRetainedDraft === "function") {
          let approval;
          try {
            approval = await approveRetainedDraft(retainedDraftId, config);
          } catch (error) {
            const latest = await refreshCandidateSnapshot(candidate);
            if (!latest) return "deferred";
            return finalizePostGenerationFailure(latest, describeError(error), config, jobId);
          }
          const latest = await refreshCandidateSnapshot(candidate);
          if (!latest) return "deferred";
          candidate = latest;
          if (approval?.ok && approval.entryId) {
            return markPublishedCandidate(candidate, {
              ...approval,
              ok: true,
              autoApproved: true,
              entryTitle: approval.entryTitle || candidate.companyName
            }, config, jobId);
          }
          retainedDraftApproval = approval;
        }
        if (routing?.disposition === "unknown") {
          return finalizePostGenerationFailure(candidate,
            "现有来源不足以确认融资主体归属，草稿已保留并等待自动补证。",
            config, jobId, {
              deferToEntityEvidence: true,
              classification: {
                category: "entity-routing-evidence",
                retryable: false
              }
            });
        }
      }
      const failure = await describeUnpublishedIngestFailure(ingestResult, readDraftById, retainedDraftApproval);
      return finalizePostGenerationFailure(candidate, failure.reason, config, jobId, failure.options);
    }
    return markPublishedCandidate(candidate, ingestResult, config, jobId);
  }

  async function refreshCandidateSnapshot(candidate) {
    const state = await readReconciledState();
    const key = candidateKey(candidate);
    const latest = (state.financingRadar?.candidates || []).find((item) => candidateKey(item) === key);
    if (latest) return latest;
    await audit.record("financing.radar.candidate.post_approval_refresh_deferred", {
      actor: "融资雷达后台",
      candidateId: candidate.id || "",
      companyName: candidate.companyName || "",
      reason: "批准后无法读取候选权威快照"
    });
    return null;
  }

  async function finalizePostGenerationFailure(candidate, reason, config, jobId, options = {}) {
    const finalized = await routingCoordinator.finalizeFailure(candidate, reason, config, options);
    if (finalized.deferred) return "deferred";
    await audit.record("financing.radar.auto_ingest.failure", {
      actor: "融资雷达后台",
      companyName: candidate.companyName,
      sourceUrl: candidate.sourceUrl,
      jobId,
      reason,
      retry: finalized.retry,
      completedBy: "job-reconcile"
    });
    return false;
  }

  async function markPublishedCandidate(candidate, ingestResult, config, jobId) {
    let notifyResult = candidate.feishuNotifyResult || null;
    if (config.feishuNotifyEnabled && !candidate.feishuNotifiedAt) {
      notifyResult = await safeNotify(candidate, ingestResult, config);
    }
    await markCandidateAutoIngest(candidate, {
      autoIngestStatus: "succeeded",
      autoIngestDisposition: "",
      autoIngestFailureCategory: "",
      autoIngestAt: new Date().toISOString(),
      autoIngestEntryId: ingestResult.entryId,
      autoIngestDraftId: "",
      autoIngestJobId: jobId,
      autoIngestError: "",
      autoIngestNextRetryAt: "",
      feishuNotifiedAt: notifyResult?.deliveryStatus === "notified" || notifyResult?.alreadyNotified ? new Date().toISOString() : (candidate.feishuNotifiedAt || ""),
      feishuNotifyResult: notifyResult,
      ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.PUBLISHED)
    });
    await audit.record("financing.radar.auto_ingest.success", {
      actor: "融资雷达后台",
      companyName: candidate.companyName,
      entryId: ingestResult.entryId,
      jobId,
      sourceUrl: candidate.sourceUrl,
      feishuSent: notifyResult?.sent || 0,
      feishuFailed: notifyResult?.failed || 0,
      completedBy: "job-reconcile"
    });
    return true;
  }

  async function markFailedCandidate(candidate, reason, config, jobId, options = {}) {
    const retry = await failureService.handleCandidateAutoIngestFailure(candidate, reason, config, options);
    await audit.record("financing.radar.auto_ingest.failure", {
      actor: "融资雷达后台",
      companyName: candidate.companyName,
      sourceUrl: candidate.sourceUrl,
      jobId,
      reason,
      retry,
      completedBy: "job-reconcile"
    });
  }

  return {
    notifyCompletedRadarJobs,
    notifyRadarJobFeishuOnce,
    reconcileCompletedRadarIngestJobs
  };
}

async function resolvePreferredRetainedDraft({ candidate = {}, nextDraftId = "", readDraftById, audit } = {}) {
  const currentDraftId = String(candidate.autoIngestDraftId || "").trim();
  const normalizedNextDraftId = String(nextDraftId || "").trim();
  if (!currentDraftId || currentDraftId === normalizedNextDraftId || typeof readDraftById !== "function") {
    return { draftId: normalizedNextDraftId, preserved: false };
  }
  const [currentResult, nextResult] = await Promise.allSettled([
    readDraftById(currentDraftId),
    readDraftById(normalizedNextDraftId)
  ]);
  const currentDraft = currentResult.status === "fulfilled" ? currentResult.value : null;
  const nextDraft = nextResult.status === "fulfilled" ? nextResult.value : null;
  const preferred = selectPreferredRetainedDraft(currentDraft, nextDraft);
  if (preferred?.id !== currentDraftId) {
    return { draftId: normalizedNextDraftId, preserved: false };
  }
  await audit?.record?.("financing.radar.retained_draft.quality_preserved", {
    actor: "融资雷达后台",
    candidateId: candidate.id || "",
    companyName: candidate.companyName || "",
    preservedDraftId: currentDraftId,
    rejectedDraftId: normalizedNextDraftId,
    preservedQualityScore: retainedDraftRank(currentDraft).qualityScore,
    rejectedQualityScore: retainedDraftRank(nextDraft).qualityScore
  });
  return { draftId: currentDraftId, preserved: true };
}

function selectPreferredRetainedDraft(currentDraft = null, nextDraft = null) {
  if (!currentDraft?.id) return nextDraft;
  if (!nextDraft?.id) return currentDraft;
  const currentRank = retainedDraftRank(currentDraft);
  const nextRank = retainedDraftRank(nextDraft);
  const rankKeys = ["safeIdentity", "fatalFree", "generationComplete", "qualityScore", "contentSize"];
  for (const key of rankKeys) {
    if (currentRank[key] === nextRank[key]) continue;
    return currentRank[key] > nextRank[key] ? currentDraft : nextDraft;
  }
  return nextDraft;
}

function retainedDraftRank(draft = null) {
  if (!draft || typeof draft !== "object") {
    return { safeIdentity: 0, fatalFree: 0, generationComplete: 0, qualityScore: -1, contentSize: 0 };
  }
  const quality = draft.quality && typeof draft.quality === "object" ? draft.quality : {};
  const gate = evaluateCompanyPublishGate({
    draft,
    quality,
    autoApproved: true,
    qualityProfile: draft.qualityProfile || "financing_radar"
  });
  const unsafeIdentity = (gate.fatalCategories || []).some((category) => (
    [
      "company_identity_mismatch",
      "company_source_entity_mismatch",
      "company_evidence_conflict"
    ].includes(category)
  ));
  return {
    safeIdentity: unsafeIdentity ? 0 : 1,
    fatalFree: gate.fatalBlocked ? 0 : 1,
    generationComplete: draft.generationState?.status === "incomplete" ? 0 : 1,
    qualityScore: Number.isFinite(Number(quality.score)) ? Number(quality.score) : 0,
    contentSize: JSON.stringify({
      summary: draft.summary || "",
      companyIntro: draft.companyIntro || "",
      sections: draft.sections || {},
      fieldEvidence: draft.fieldEvidence || []
    }).length
  };
}

async function describeUnpublishedIngestFailure(ingestResult, readDraftById, retainedDraftApproval = null) {
  const fallback = {
    reason: ingestResult.error || "入库任务完成但未自动发布公司条目",
    options: {
      classification: {
        ...classifyRadarAutoIngestFailure({
          code: RADAR_FAILURE_CODES.INGEST_UNPUBLISHED
        })
      }
    }
  };
  if (!ingestResult.draftId || typeof readDraftById !== "function") return fallback;
  const draft = await readDraftById(ingestResult.draftId);
  if (isIncompleteCompanyGeneration(draft)) {
    const timeoutFailures = Math.max(0, Number(draft?.generationState?.timeoutFailures || 0));
    return recoverableDraftFailure(timeoutFailures
      ? `公司生成不完整：模型请求超时 ${timeoutFailures} 次`
      : "公司生成不完整：存在未完成的字段组", "generation-incomplete");
  }
  const quality = retainedDraftApproval?.quality && typeof retainedDraftApproval.quality === "object" ? retainedDraftApproval.quality : (draft?.quality && typeof draft.quality === "object" ? draft.quality : {});
  const gate = evaluateCompanyPublishGate({
    draft,
    quality,
    autoApproved: true,
    qualityProfile: draft?.qualityProfile || "financing_radar"
  });
  const identityConflict = (gate.fatalCategories || []).some((category) => [
    "company_identity_mismatch",
    "company_source_entity_mismatch",
    "company_evidence_conflict"
  ].includes(category));
  if (identityConflict) {
    return manualReviewFailure(
      `公司草稿存在实体身份或关键证据冲突：${(gate.fatalCategories || []).join("、")}`,
      RADAR_FAILURE_CODES.ENTITY_CONFLICT
    );
  }
  if (!isAutomaticallyRecoverableFinancingGate(gate)) {
    return manualReviewFailure(
      gate.reason || retainedDraftApproval?.error || ingestResult.error || "公司草稿存在不可自动修复的质量阻断",
      RADAR_FAILURE_CODES.QUALITY_BLOCKED
    );
  }
  const categories = Array.from(new Set([
    ...(gate.fatalCategories || []),
    ...(gate.categories || []).filter((category) => quality.findings?.some((finding) => (
      finding?.category === category && ["error", "warn"].includes(finding?.severity)
    )))
  ])).slice(0, 8);
  return recoverableDraftFailure(
    `公司草稿存在可自动修复阻断项：${categories.join("、") || gate.reason || "质量门未通过"}`,
    "quality-recoverable"
  );
}

function recoverableDraftFailure(reason, category) {
  return {
    reason,
    options: {
      deferToRetainedDraftRecovery: true,
      classification: {
        retryable: true,
        category,
        code: category === "generation-incomplete"
          ? RADAR_FAILURE_CODES.GENERATION_INCOMPLETE
          : RADAR_FAILURE_CODES.QUALITY_RECOVERABLE,
        retryMessage: "保留草稿自动恢复"
      }
    }
  };
}

function manualReviewFailure(reason, code) {
  return {
    reason,
    options: {
      manualReviewRequired: true,
      classification: classifyRadarAutoIngestFailure({ code })
    }
  };
}

function isIncompleteCompanyGeneration(draft = null) {
  if (!draft || typeof draft !== "object") return false;
  if (draft.generationState?.status === "incomplete") return true;
  return (draft.quality?.findings || []).some((finding) => (
    finding?.category === "company_generation_incomplete"
    || finding?.category === "financing_radar_financing_missing"
  ));
}

function normalizeCompletedIngestResult(result = {}, jobId = "") {
  const value = result && typeof result === "object" ? result : {};
  return {
    ok: Boolean(value.ok),
    error: value.error || "",
    draftId: value.draftId || "",
    entryId: value.entryId || "",
    entryTitle: value.entryTitle || value.companyName || "",
    companyName: value.companyName || value.entryTitle || "",
    updatedExisting: Boolean(value.updatedExisting),
    autoApproved: Boolean(value.autoApproved),
    jobId
  };
}

module.exports = {
  createRadarAutoIngestReconciler,
  describeUnpublishedIngestFailure,
  isIncompleteCompanyGeneration,
  normalizeCompletedIngestResult,
  selectPreferredRetainedDraft
};
