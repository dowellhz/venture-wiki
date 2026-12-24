"use strict";

const { buildRetainedDraftRepairPlan } = require("./financing-retained-draft-repair-plan.js");
const { reserveRetainedDraftRepair } = require("./financing-retained-draft-repair-budget.js");
const {
  isRecoveryStageExhausted,
  isScheduledRecoveryBlockedByBudget,
  resolveRetainedDraftRetryStage
} = require("./financing-retained-draft-retry-stage.js");

const { evaluateCompanyPublishGate } = require("../company/public.js");
const {
  recoverCompanyDraftFinancingFromCandidate
} = require("../company/public.js");
const {
  FINANCING_PUBLICATION_EXPIRED_REASON,
  evaluateDraftPublicationFreshness
} = require("../entry/public.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");
const { candidateKey, normalizeCompanyName } = require("./auto-ingest-utils.js");
const {
  evaluateRetainedDraftReviewDecision,
  requiresFinancingDraftRepair
} = require("./financing-draft-recovery-policy.js");
const {
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  isRecordedRetainedDraftRetry,
  isRetainedDraftRetryDue
} = require("./financing-retained-draft-retry-policy.js");

function createFinancingRetainedDraftRecoveryExecutor(deps = {}) {
  const runtime = {
    ...deps,
    verifyRetainedDraftProvenance: deps.verifyRetainedDraftProvenance || deps.defaultVerifyRetainedDraftProvenance,
    log: deps.log || (() => {}),
    now: deps.now || (() => new Date().toISOString()),
    completedJobsPromise: null
  };
  return {
    recoverRetainedDrafts: (state, config) => recoverRetainedDrafts(runtime, state, config)
  };
}

async function recoverRetainedDrafts(runtime, state = {}, config = {}) {
  runtime.completedJobsPromise = null;
  const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
  const limit = Math.max(1, Number(config.autoIngestReviewRecoveryMaxPerRun || 1));
  const totals = emptyOutcome();
  for (const candidate of candidates) {
    if (totals.attempted >= limit || !runtime.isRetainedDraftRecoveryCandidate(candidate)) continue;
    if (isRecordedRetainedDraftRetry(candidate) && !isRetainedDraftRetryDue(candidate, runtime.now())
      && !isScheduledRecoveryBlockedByBudget(candidate, config)) continue;
    addOutcome(totals, await recoverCandidateSafely(runtime, candidate, state, config));
  }
  if (totals.attempted) {
    runtime.log(`retained draft recovery attempted=${totals.attempted} published=${totals.published} blocked=${totals.blocked} archived=${totals.archived}`);
  }
  return {
    attempted: totals.attempted,
    published: totals.published,
    blocked: totals.blocked,
    ...(totals.archived ? { archived: totals.archived } : {})
  };
}

async function recoverCandidateSafely(runtime, candidate, state, config) {
  const context = { jobId: "", draftId: "", attempted: 0 };
  try {
    return await recoverCandidate(runtime, candidate, state, config, context);
  } catch (error) {
    if (context.stageRecovery) {
      await scheduleRecoverableRetry(runtime, candidate, {
        ...context.stageRecovery, reason: error?.message || String(error)
      }, context, config);
    }
    await runtime.audit.record("financing.radar.retained_draft_recovery.failure", {
      actor: "融资雷达历史草稿恢复",
      companyName: candidate.companyName,
      candidateId: candidate.id || "",
      draftId: context.draftId,
      jobId: context.jobId,
      reason: error?.message || String(error)
    });
    return outcome({ attempted: context.attempted });
  }
}

async function recoverCandidate(runtime, candidate, state, config, context) {
  const job = await resolveCandidateJob(runtime, candidate);
  context.jobId = String(job?.id || "").trim();
  let draft = await resolveRetainedDraft(runtime, candidate, job);
  const existingEntry = runtime.findExistingEntry?.(candidate.companyName, state.entries || []);
  if (existingEntry?.id && !draft?.id) {
    await reconcileExistingEntry(runtime, candidate, existingEntry, context.jobId, config);
    return outcome({ attempted: 1, published: 1 });
  }
  if (!draft?.id || draft.type !== "公司") return emptyOutcome();
  const freshness = evaluateDraftPublicationFreshness(draft, {
    financingRadarPublicationMaxAgeDays: config.draftPublicationMaxAgeDays,
    now: runtime.now
  });
  if (isArchivedDraft(draft) || freshness.expired) {
    await archiveExpiredCandidate(runtime, candidate, draft, freshness, context.jobId);
    return outcome({ attempted: 1, archived: 1 });
  }
  const provenance = await runtime.verifyRetainedDraftProvenance({ candidate, draft, job });
  if (!provenance?.ok) return emptyOutcome();
  draft = provenance.draft || draft;
  const reviewDecision = evaluateRetainedDraftReviewDecision(
    candidate,
    draft,
    runtime.isWorkflowRetainedDraftRecoveryCandidate(candidate)
  );
  if (!reviewDecision.allowed) return emptyOutcome();
  context.draftId = String(draft.id || "").trim();
  draft = await persistStructuredFinancing(runtime, candidate, draft, context);
  return continueRecovery(runtime, candidate, draft, reviewDecision.gate, context, config);
}

async function continueRecovery(runtime, candidate, draft, initialGate, context, config) {
  const fingerprint = runtime.recoveryFingerprint(draft);
  const previousRecovery = candidate.autoIngestReviewRecovery || null;
  if (sameRecordedRecovery(previousRecovery, fingerprint)) {
    if (previousRecovery.status !== "retry-scheduled") {
      if (!canResumeRecordedRecovery(runtime, previousRecovery, initialGate)) return emptyOutcome();
      context.attempted = 1;
      if (previousRecovery.status === "repair-running") context.stageRecovery = previousRecovery;
      await scheduleRecoverableRetry(runtime, candidate, previousRecovery, context, config);
      return outcome({ attempted: 1, blocked: 1 });
    }
  }
  context.attempted = 1;
  const repairPlan = retainedScheduledRepairPlan(previousRecovery, fingerprint) || buildRetainedDraftRepairPlan({ gate: initialGate, quality: draft.quality });
  if (repairPlan.requiresBodyRepair
    && isRecoveryStageExhausted(previousRecovery, "gate_reaudit", config.retainedDraftRepairMaxAttempts)) {
    context.stageRecovery = previousRecovery;
    await scheduleRecoverableRetry(runtime, candidate, { ...previousRecovery, repairPlan }, context, config);
    return outcome({ attempted: 1, blocked: 1 });
  }
  if (repairPlan.requiresBodyRepair && requiresFinancingDraftRepair(initialGate, previousRecovery)
    && typeof runtime.autoFixRetainedDraft === "function") {
    if (!await reserveRecoveryStage(runtime, candidate, repairPlan, fingerprint, context, config)) {
      return outcome({ attempted: 1, blocked: 1 });
    }
    const fixed = await runtime.autoFixRetainedDraft(context.draftId, { ...config, retainedDraftRepairPlan: repairPlan });
    if (fixed?.ok === false) throw new Error(fixed.error || "历史草稿自动修复失败");
  }
  const repairedDraft = await runtime.readDraftById(context.draftId) || draft;
  const auditPlan = { ...repairPlan, stage: "gate_reaudit", requiresBodyRepair: false, nextAction: "gate_reaudit" };
  if (!await reserveRecoveryStage(runtime, candidate, auditPlan, fingerprint, context, config)) {
    return outcome({ attempted: 1, blocked: 1 });
  }
  const approval = await runtime.approveRetainedDraft(context.draftId, config);
  const currentCandidate = await refreshCandidateAfterMutation(runtime, candidate);
  if (approval?.ok && approval.entryId) {
    await completePublishedRecovery(runtime, currentCandidate, approval, context, config);
    return outcome({ attempted: 1, published: 1 });
  }
  await recordBlockedRecovery(runtime, currentCandidate, repairedDraft, approval, context, config);
  return outcome({ attempted: 1, blocked: 1 });
}

async function refreshCandidateAfterMutation(runtime, candidate) {
  if (typeof runtime.readReconciledState !== "function") return candidate;
  const state = await runtime.readReconciledState();
  const key = candidateKey(candidate);
  const current = (state?.financingRadar?.candidates || [])
    .find((item) => candidateKey(item) === key);
  if (!current) {
    throw Object.assign(new Error("草稿复审后未找到关联融资雷达候选"), {
      code: "RADAR_CANDIDATE_NOT_FOUND",
      candidateId: key
    });
  }
  Object.assign(candidate, current);
  return candidate;
}

async function reserveRecoveryStage(runtime, candidate, plan, fingerprint, context, config) {
  const reserved = await reserveRetainedDraftRepair({ candidate, plan,
    recovery: { ...(context.stageRecovery || candidate.autoIngestReviewRecovery), fingerprint,
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION, draftId: context.draftId },
    maxAttempts: config.retainedDraftRepairMaxAttempts, now: runtime.now, persist: runtime.markCandidateAutoIngest });
  context.stageRecovery = reserved.recovery;
  context.attemptedStages = [...(context.attemptedStages || []), plan.stage];
  if (!reserved.allowed) await scheduleRecoverableRetry(runtime, candidate, reserved.recovery, context, config);
  return reserved.allowed;
}

async function persistStructuredFinancing(runtime, candidate, draft, context) {
  const recovery = recoverCompanyDraftFinancingFromCandidate({ draft, candidate });
  if (!recovery.changed) return draft;
  if (typeof runtime.writeDraftRecord !== "function") throw new Error("融资雷达结构化草稿恢复写入能力不可用");
  const persistedDraft = { ...recovery.draft, updatedAt: runtime.now() };
  const write = await runtime.writeDraftRecord(persistedDraft);
  if (write?.ok === false) throw new Error(write.error || "融资雷达结构化草稿恢复写入失败");
  await runtime.audit.record("financing.radar.retained_draft_recovery.structured_financing_recovered", {
    actor: "融资雷达历史草稿恢复",
    companyName: candidate.companyName,
    candidateId: candidate.id || "",
    draftId: context.draftId,
    jobId: context.jobId,
    recoveredSections: recovery.recoveredSections,
    policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION
  });
  return persistedDraft;
}

async function recordBlockedRecovery(runtime, candidate, repairedDraft, approval, context, config) {
  const quality = approval?.quality || {};
  const gate = evaluateCompanyPublishGate({
    draft: repairedDraft,
    quality,
    autoApproved: true,
    qualityProfile: "financing_radar"
  });
  const reason = approval?.error || gate.reason || "历史草稿重新审批未通过";
  const recovery = {
    policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
    fingerprint: runtime.recoveryFingerprint(repairedDraft),
    status: gate.fatalBlocked ? "fatal-blocked" : "blocked",
    attemptedAt: runtime.now(),
    draftId: context.draftId,
    qualityScore: Number(quality.score || 0),
    qualityStatus: quality.status || "",
    fatalCategories: gate.fatalCategories || [],
    categories: gate.categories || [],
    repairPlan: buildRetainedDraftRepairPlan({ gate, quality, reason }),
    stageAttempts: context.stageRecovery?.stageAttempts || candidate.autoIngestReviewRecovery?.stageAttempts || {},
    stageLimits: context.stageRecovery?.stageLimits || candidate.autoIngestReviewRecovery?.stageLimits || {},
    reason
  };
  await runtime.markCandidateAutoIngest(candidate, {
    autoIngestDraftId: context.draftId,
    autoIngestReviewRecovery: recovery
  });
  await runtime.audit.record("financing.radar.retained_draft_recovery.blocked", {
    actor: "融资雷达历史草稿恢复",
    companyName: candidate.companyName,
    candidateId: candidate.id || "",
    draftId: context.draftId,
    jobId: context.jobId,
    policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
    qualityScore: Number(quality.score || 0),
    qualityStatus: quality.status || "",
    fatalCategories: gate.fatalCategories || [],
    reason
  });
  if (runtime.isAutomaticallyRecoverableGate(gate)) {
    await scheduleRecoverableRetry(runtime, candidate, recovery, context, config);
  }
}

async function reconcileExistingEntry(runtime, candidate, entry, jobId, config) {
  await runtime.completeRecoveredCandidate(candidate, {
    ok: true,
    entryId: entry.id,
    entryTitle: entry.title || candidate.companyName
  }, jobId, config);
  await runtime.audit.record("financing.radar.retained_draft_recovery.reconciled", {
    actor: "融资雷达历史草稿恢复",
    companyName: candidate.companyName,
    candidateId: candidate.id || "",
    entryId: entry.id,
    jobId,
    policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION
  });
}

async function completePublishedRecovery(runtime, candidate, approval, context, config) {
  await runtime.completeRecoveredCandidate(candidate, approval, context.jobId, config);
  await runtime.audit.record("financing.radar.retained_draft_recovery.published", {
    actor: "融资雷达历史草稿恢复",
    companyName: candidate.companyName,
    candidateId: candidate.id || "",
    draftId: context.draftId,
    entryId: approval.entryId,
    jobId: context.jobId,
    policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION
  });
}

async function archiveExpiredCandidate(runtime, candidate, draft, freshness, jobId) {
  const timestamp = runtime.now();
  const reason = freshness.reason || draft.publicationFreshness?.reason || "融资雷达草稿已超过发布窗口";
  await runtime.markCandidateAutoIngest(candidate, {
    status: "已归档",
    autoIngestStatus: "failed",
    autoIngestDisposition: "expired",
    autoIngestFailureCategory: "publication-expired",
    autoIngestAt: timestamp,
    autoIngestError: `${reason}；已停止自动修复和发布。`,
    autoIngestJobId: "",
    autoIngestNextRetryAt: "",
    archivedAt: timestamp,
    archiveReason: FINANCING_PUBLICATION_EXPIRED_REASON,
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, {
      updatedAt: timestamp,
      blockingCode: "publication_expired"
    })
  });
  await runtime.audit.record("financing.radar.retained_draft_recovery.expired", {
    actor: "融资雷达历史草稿恢复",
    companyName: candidate.companyName,
    candidateId: candidate.id || "",
    draftId: draft.id,
    jobId,
    referenceAt: freshness.referenceAt || draft.publicationFreshness?.referenceAt || "",
    expiresAt: freshness.expiresAt || draft.publicationFreshness?.expiresAt || "",
    maxAgeDays: freshness.maxAgeDays || draft.publicationFreshness?.maxAgeDays || 0,
    reason
  });
}

async function scheduleRecoverableRetry(runtime, candidate, recovery, context, config) {
  if (typeof runtime.scheduleCandidateAutoIngestRetry !== "function") return null;
  const fatalCategories = Array.isArray(recovery.fatalCategories) ? recovery.fatalCategories : [];
  const plan = recovery.repairPlan || buildRetainedDraftRepairPlan({ gate: recovery, reason: recovery.reason });
  const { retryStage, validationExhausted } = resolveRetainedDraftRetryStage(
    recovery, plan, config.retainedDraftRepairMaxAttempts
  );
  const reason = validationExhausted
    ? "保留草稿仍需正文修复，但下游门禁复审预算已耗尽"
    : plan.requiresBodyRepair
    ? `保留草稿自动修复后仍有可重建阻断项：${plan.blockers.map((item) => item.code).join("、")}`
    : `保留草稿需要复审：${plan.blockers.map((item) => item.code).join("、")}；${recovery.reason || "审批结果缺少明确阻断依据"}`;
  const retry = await runtime.scheduleCandidateAutoIngestRetry(
    context.stageRecovery ? { ...candidate, autoIngestReviewRecovery: recovery } : candidate,
    reason,
    config,
    { recoveryFromTerminal: true, repairStage: retryStage, attemptRecorded: true }
  );
  const currentCandidate = await refreshCandidateAfterMutation(runtime, candidate);
  const retryStatus = retry?.status || "retrying";
  await runtime.markCandidateAutoIngest(currentCandidate, {
    autoIngestReviewRecovery: {
      ...recovery,
      status: retryStatus === "retrying" ? "retry-scheduled" : "retry-exhausted",
      attempts: retry?.attempts,
      repairPlan: plan,
      stageAttempts: { ...(recovery.stageAttempts || {}), [retryStage]: retry?.attempts || 0 },
      retryUpdatedAt: runtime.now()
    }
  });
  await runtime.audit.record(`financing.radar.retained_draft_recovery.${retryStatus === "retrying" ? "retry_scheduled" : "retry_exhausted"}`, {
    actor: "融资雷达历史草稿恢复",
    companyName: currentCandidate.companyName,
    candidateId: currentCandidate.id || "",
    draftId: context.draftId,
    jobId: context.jobId,
    fatalCategories,
    attempts: retry?.attempts,
    maxAttempts: retry?.maxAttempts,
    policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION
  });
  return retry;
}

function retainedScheduledRepairPlan(recovery, fingerprint) {
  const plan = recovery?.repairPlan;
  return sameRecordedRecovery(recovery, fingerprint) && recovery.status === "retry-scheduled"
    && ["body_repair", "source_evidence", "gate_reaudit"].includes(plan?.stage)
    && Array.isArray(plan.blockers) ? plan : null;
}

async function resolveCandidateJob(runtime, candidate) {
  const linkedJobId = String(candidate.autoIngestJobId || "").trim();
  if (linkedJobId) {
    const linkedJob = await runtime.jobStore.readIngestJob(linkedJobId, { hydrateResult: true });
    if (linkedJob) return linkedJob;
  }
  if (!runtime.completedJobsPromise) {
    runtime.completedJobsPromise = runtime.jobStore.readIngestJobSummaries({
      radarOnly: true,
      statuses: ["completed"],
      limit: 500
    });
  }
  const companyKey = normalizeCompanyName(candidate.companyName);
  const summary = (await runtime.completedJobsPromise)
    .filter((job) => normalizeCompanyName(jobCompanyName(job)) === companyKey)
    .filter((job) => retainedDraftId(job))
    .sort((left, right) => jobTimestamp(right) - jobTimestamp(left))[0];
  return summary?.id
    ? runtime.jobStore.readIngestJob(summary.id, { hydrateResult: true })
    : null;
}

async function resolveRetainedDraft(runtime, candidate, job) {
  const draftId = String(retainedDraftId(job) || candidate.autoIngestDraftId || "").trim();
  if (draftId) {
    const linkedDraft = await runtime.readDraftById(draftId);
    if (linkedDraft) return linkedDraft;
  }
  if (typeof runtime.readLatestCompanyDraftByTitle !== "function") return null;
  const profiledDraft = await runtime.readLatestCompanyDraftByTitle(candidate.companyName, "financing_radar");
  return profiledDraft || runtime.readLatestCompanyDraftByTitle(candidate.companyName, "");
}

function sameRecordedRecovery(recovery, fingerprint) {
  return recovery?.policyVersion === FINANCING_REVIEW_RECOVERY_POLICY_VERSION
    && recovery?.fingerprint === fingerprint;
}

function canResumeRecordedRecovery(runtime, recovery, currentGate) {
  return typeof runtime.scheduleCandidateAutoIngestRetry === "function"
    && recovery.status !== "retry-exhausted"
    && (runtime.isAutomaticallyRecoverableGate(currentGate)
      || runtime.isAutomaticallyRecoverableGate(recovery));
}

function isArchivedDraft(draft = {}) {
  return String(draft.lifecycleStatus || "").trim() === "已归档"
    || String(draft.archiveReason || "").trim() === FINANCING_PUBLICATION_EXPIRED_REASON;
}

function jobCompanyName(job = {}) {
  return job.payload?.companyName
    || job.payload?.entryName
    || job.result?.companyName
    || job.result?.entryTitle
    || "";
}

function jobTimestamp(job = {}) {
  const value = Date.parse(job.completedAt || job.updatedAt || job.startedAt || "");
  return Number.isFinite(value) ? value : 0;
}

function retainedDraftId(job = {}) {
  if (job?.status !== "completed" || job?.result?.ok !== true || job?.result?.autoApproved === true) return "";
  return String(job.result?.draftId || "").trim();
}

function emptyOutcome() {
  return outcome({});
}

function outcome({ attempted = 0, published = 0, blocked = 0, archived = 0 }) {
  return { attempted, published, blocked, archived };
}

function addOutcome(target, source) {
  for (const key of ["attempted", "published", "blocked", "archived"]) target[key] += source[key] || 0;
}

module.exports = { createFinancingRetainedDraftRecoveryExecutor };
