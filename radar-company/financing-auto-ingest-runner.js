"use strict";
const { Result } = require("../shared/result.js");

const { createCandidateAutoIngestMarker } = require("./financing-candidate-update-service.js");
const { createFinancingJobRecoveryService, canResumeExhaustedScheduling } = require("./financing-job-recovery-service.js");
const { createFinancingBudgetWaitRecoveryService } = require("./financing-budget-wait-recovery-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { findRadarCompanyEntry } = require("./state.js");
const {
  shouldAutoIngestCandidate: shouldAutoIngestCandidateBase,
  normalizeCompanyName,
  collectActiveRadarIngestCompanies,
  collectCapacityOccupyingRadarIngestJobs,
  collectRadarIngestCompanies
} = require("./auto-ingest-utils.js");
const { createRadarIngestJobStore } = require("./financing-auto-ingest-job-store.js");
const { createRadarAutoIngestTrigger } = require("./financing-auto-ingest-trigger.js");
const { createRadarAutoIngestFailureService } = require("./financing-auto-ingest-failure-service.js");
const { createRadarAutoIngestCleanupService } = require("./financing-auto-ingest-cleanup-service.js");
const { createRadarAutoIngestReconciler } = require("./financing-auto-ingest-reconciler.js");
const { createFinancingEntityEvidenceRecoveryService } = require("./financing-entity-evidence-recovery-service.js");
const { createFinancingAutoIngestSourceHydrationService } = require("./financing-auto-ingest-source-hydration-service.js");
const { createFinancingCandidateIdentityService } = require("./financing-candidate-identity-service.js");
const { createFinancingAutoIngestNameGuardService } = require("./financing-auto-ingest-name-guard-service.js");
const { createFinancingRetainedDraftRecoveryService } = require("./financing-retained-draft-recovery-service.js");
const { createFinancingDraftProvenanceService } = require("./financing-draft-provenance-service.js");
const { createFinancingDraftExpirationService } = require("./financing-draft-expiration-service.js");
const { createFinancingCandidateNameCorrectionService } = require("./financing-candidate-name-correction-service.js");
const {
  createFinancingCandidateSemanticBacklogService
} = require("./financing-candidate-semantic-backlog-service.js");
const {
  createFinancingCandidateLibraryRoutingService
} = require("./financing-candidate-library-routing-service.js");
const {
  createFinancingPostGenerationRoutingService
} = require("./financing-post-generation-routing-service.js");
const {
  createFinancingOverseasDuplicateGuardService
} = require("./financing-overseas-duplicate-guard-service.js");
const {
  createFinancingAutoIngestCandidateLifecycleService
} = require("./financing-auto-ingest-candidate-lifecycle-service.js");
const {
  createFinancingRadarCandidateWorkCoordinator
} = require("./financing-radar-candidate-work-coordinator.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

function createFinancingAutoIngestRunner(deps = {}) {
  const id = deps.id || ((prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`);
  const audit = createAuditRecorder(deps.stateStore?.appendAuditEvent);
  const readReconciledState = deps.readReconciledState;
  const writeRadarState = deps.writeRadarState;
  const autoIngestLease = deps.autoIngestLease || null;
  const log = deps.log || (() => {});
  const runStage = createRunStage(deps.isStopping);
  const durableNotificationStore = deps.postgresWikiStore?.isEnabled?.() ? deps.postgresWikiStore : null;
  const jobStore = createRadarIngestJobStore(deps);
  const hasManualIngestBacklog = createManualIngestBacklogReader(jobStore);
  const workCoordinator = createFinancingRadarCandidateWorkCoordinator({
    store: deps.postgresWikiStore,
    id,
    now: deps.nowMs
  });
  const markCandidateAutoIngest = createCandidateAutoIngestMarker({
    readReconciledState,
    writeRadarState,
    patchFinancingRadarCandidate: deps.postgresWikiStore?.isEnabled?.()
      ? deps.postgresWikiStore.patchFinancingRadarCandidate : null
  });
  const entityEvidenceRecovery = createFinancingEntityEvidenceRecoveryService({
    searchPort: deps.searchPort,
    workCoordinator,
    prepareBudget: deps.modelBudgetContextService?.prepareCandidate,
    normalizeCandidate: deps.normalizeFinancingCandidateSemantics,
    readDraftById: deps.readDraftById,
    readSourcesByIds: deps.readSourcesByIds,
    appendAuditEvent: deps.stateStore?.appendAuditEvent,
    now: deps.nowMs
  });
  const semanticBacklogService = createFinancingCandidateSemanticBacklogService({
    normalizeCandidate: deps.normalizeFinancingCandidateSemantics,
    prepareBudget: deps.modelBudgetContextService?.prepareCandidate,
    workCoordinator,
    writeRadarState,
    appendAuditEvent: deps.stateStore?.appendAuditEvent,
    now: deps.now
  });
  const candidateLibraryRoutingService = createFinancingCandidateLibraryRoutingService({
    persistCandidate: markCandidateAutoIngest,
    appendAuditEvent: deps.stateStore?.appendAuditEvent,
    now: deps.now
  });
  const postGenerationRoutingService = createFinancingPostGenerationRoutingService({
    normalizeCandidate: deps.normalizeFinancingCandidateSemantics,
    readDraftById: deps.readDraftById,
    readSourcesByIds: deps.readSourcesByIds,
    writeDraftRecord: deps.writeDraftRecord,
    persistCandidate: markCandidateAutoIngest,
    appendAuditEvent: deps.stateStore?.appendAuditEvent,
    now: deps.now
  });
  const shouldAutoIngestCandidate = (candidate, existingEntries, config) => shouldAutoIngestCandidateBase(
    candidate, existingEntries, config, findExistingCompany
  );
  const trigger = createRadarAutoIngestTrigger(deps);
  const failureService = createRadarAutoIngestFailureService({
    markCandidateAutoIngest,
    audit,
    log
  });
  const recoveryService = createFinancingJobRecoveryService({ store: deps.postgresWikiStore, audit, nowMs: deps.nowMs });
  const budgetWaitRecovery = createFinancingBudgetWaitRecoveryService({ store: deps.postgresWikiStore, audit, nowMs: deps.nowMs });
  const cleanupService = createRadarAutoIngestCleanupService({
    recoveryService,
    jobStore,
    readReconciledState,
    persistCandidate: markCandidateAutoIngest,
    scheduleCandidateAutoIngestRetry: failureService.scheduleCandidateAutoIngestRetry,
    audit,
    log,
    processStartedAtMs: deps.processStartedAtMs,
    nowMs: deps.nowMs
  });
  const sourceHydrationService = createFinancingAutoIngestSourceHydrationService({
    ...deps,
    writeRadarState,
    workCoordinator,
    audit,
    log
  });
  const identityService = createIdentityService(deps, { readReconciledState, writeRadarState, persistCandidate: markCandidateAutoIngest });
  const nameGuardService = createFinancingAutoIngestNameGuardService({
    ...deps,
    persistCandidate: markCandidateAutoIngest
  });
  const reconciler = createRadarAutoIngestReconciler({
    jobStore,
    readReconciledState,
    writeRadarState,
    markCandidateAutoIngest,
    failureService,
    audit,
    log,
    findEntryById: deps.findEntryById,
    internalApiHeaders: deps.internalApiHeaders,
    fetchImpl: deps.fetchImpl,
    claimFinancingRadarNotification: durableNotificationStore?.claimFinancingRadarNotification,
    completeFinancingRadarNotification: durableNotificationStore?.completeFinancingRadarNotification,
    seedFinancingRadarNotificationClaims: durableNotificationStore?.seedFinancingRadarNotificationClaims,
    readDraftById: deps.readDraftById,
    postGenerationRoutingService,
    workCoordinator,
    approveRetainedDraft: trigger.approveRetainedDraft
  });
  const completeRecoveredCandidate = (candidate, approval, jobId, config) => completeRecoveredFinancingCandidate({
    reconciler,
    markCandidateAutoIngest
  }, candidate, approval, jobId, config);
  const candidateLifecycleService = createFinancingAutoIngestCandidateLifecycleService({
    id,
    identityService,
    markCandidateAutoIngest,
    trigger,
    failureService,
    reconciler,
    audit,
    workCoordinator
  });
  const draftProvenanceService = createFinancingDraftProvenanceService({
    readSourcesByIds: deps.readSourcesByIds,
    writeDraftRecord: deps.writeDraftRecord,
    appendAuditEvent: deps.stateStore?.appendAuditEvent
  });
  const draftExpirationService = createDraftExpirationService(deps, log, workCoordinator);
  const retainedDraftRecoveryService = createFinancingRetainedDraftRecoveryService({
    jobStore,
    readDraftById: deps.readDraftById || (async () => null),
    readLatestCompanyDraftByTitle: deps.readLatestCompanyDraftByTitle || (async () => null),
    readReconciledState,
    writeDraftRecord: deps.writeDraftRecord,
    verifyRetainedDraftProvenance: draftProvenanceService.verifyAndBackfill,
    autoFixRetainedDraft: trigger.autoFixRetainedDraft,
    approveRetainedDraft: trigger.approveRetainedDraft,
    findExistingEntry: findExistingCompany,
    markCandidateAutoIngest,
    scheduleCandidateAutoIngestRetry: failureService.scheduleCandidateAutoIngestRetry,
    completeRecoveredCandidate,
    audit,
    log
  });
  const nameCorrectionService = createFinancingCandidateNameCorrectionService({
    correctCandidateName: deps.correctFinancingCandidateName,
    workCoordinator,
    prepareBudget: deps.modelBudgetContextService?.prepareCandidate,
    persistCandidate: markCandidateAutoIngest,
    appendAuditEvent: deps.stateStore?.appendAuditEvent
  });
  const overseasDuplicateGuardService = createFinancingOverseasDuplicateGuardService({
    readUsCompanyRecords: deps.postgresWikiStore?.readUsCompanyRecords,
    persistCandidate: markCandidateAutoIngest,
    appendAuditEvent: deps.stateStore?.appendAuditEvent
  });
  async function autoIngestFinancingCandidates(config) {
    if (deps.isStopping?.()) return Result.ok({ skipped: true, reason: "stopping" });
    const release = autoIngestLease
      ? await autoIngestLease.acquire("auto-ingest")
      : async () => {};
    if (!release) {
      log("skip auto-ingest shared-lease-active");
      await audit.record("financing.radar.auto_ingest.lease_skipped", {
        actor: "融资雷达后台",
        reason: "另一个雷达进程正在执行候选补证或自动入库"
      });
      return { skipped: true, reason: "shared-lease-active" };
    }
    try {
      return await runAutoIngestFinancingCandidates(config);
    } catch (error) {
      if (error.code === "RADAR_WORKER_STOPPING") return Result.ok({ skipped: true, reason: "stopping" });
      throw error;
    } finally {
      await release();
    }
  }
  async function runAutoIngestFinancingCandidates(config) {
    if (draftExpirationService) await runStage(() => draftExpirationService.archiveExpiredDrafts(config));
    await runStage(() => recoveryService.recover(config));
    await runStage(() => reconciler.reconcileCompletedRadarIngestJobs(config));
    await runStage(() => cleanupService.cleanupStaleQueuedRadarJobs(config));
    let recoveryState = await runStage(() => readReconciledState());
    if (await runStage(() => budgetWaitRecovery.recover(recoveryState, config))) recoveryState = await runStage(() => readReconciledState());
    const semanticState = await runStage(() => semanticBacklogService.processPendingCandidates(recoveryState, config));
    const routedState = await runStage(() => candidateLibraryRoutingService.routeCandidates(semanticState, config));
    const nameCorrectedState = await runStage(() => nameCorrectionService.repairFailedCandidateNames(routedState, config));
    const duplicateGuardedState = await runStage(() => overseasDuplicateGuardService.archiveExistingOverseasCompanies(nameCorrectedState));
    await runStage(() => entityEvidenceRecovery.recover(duplicateGuardedState, config));
    await runStage(() => retainedDraftRecoveryService.recoverRetainedDrafts(duplicateGuardedState, config));
    if (await runStage(() => hasManualIngestBacklog())) {
      log("skip auto-ingest manual-ingest-backlog");
      return;
    }
    const cleanedState = await runStage(() => cleanupService.cleanupStaleAutoIngestRuns(config));
    const repairedState = await runStage(() => identityService.repairFailedCandidates(cleanedState, config));
    const state = await runStage(() => failureService.finalizeNonRetryableAutoIngestFailures(repairedState, config));
    const guardedState = await runStage(() => nameGuardService.archiveInvalidCandidateNames(state));
    const nameVerifiedState = await runStage(() => nameCorrectionService.verifyPendingCandidateNames(guardedState, config));
    await runStage(() => cleanupService.cleanupDuplicateActiveRadarJobs(config));
    await runStage(() => cleanupService.cleanupExcessActiveRadarJobs(config.autoIngestMaxActiveJobs, config));
    const hydratedState = await runStage(() => sourceHydrationService.hydrateSourceEvidenceForAutoIngest(
      nameVerifiedState,
      config,
      findExistingCompany
    ));
    const selected = await runStage(() => selectAutoIngestCandidates(hydratedState, config, {
      jobStore, shouldAutoIngestCandidate, resumeScheduling: workCoordinator.isDurable(), log
    }));
    if (!selected.length) return;
    const serverHealth = await runStage(() => trigger.checkIngestServer(config));
    if (!serverHealth.ok) {
      const fresh = selected.filter(item => !item.resumeScheduling).map(item => item.candidate);
      await runStage(() => markSelectedServerUnavailable(fresh, serverHealth.error, config));
      return;
    }
    for (const { candidate, resumeScheduling } of selected) {
      await runStage(() => candidateLifecycleService.enqueueCandidate(candidate, config, {
        resumeScheduling, entries: hydratedState.entries || []
      }));
    }
    return { skipped: false, selected: selected.length };
  }
  async function markSelectedServerUnavailable(selected, error, config) {
    const reason = `主服务不可用，未调用入库接口：${error}`;
    for (const candidate of selected) {
      const retry = await failureService.scheduleCandidateDispatchRetry(candidate, reason, config);
      await audit.record("financing.radar.auto_ingest.failure", {
        actor: "融资雷达后台",
        companyName: candidate.companyName,
        sourceUrl: candidate.sourceUrl,
        reason,
        retry
      });
    }
  }

  return {
    autoIngestFinancingCandidates,
    cleanupStaleAutoIngestRuns: cleanupService.cleanupStaleAutoIngestRuns
  };
}

async function selectAutoIngestCandidates(state, config, { jobStore, shouldAutoIngestCandidate, resumeScheduling, log }) {
  const activeRadarJobs = await jobStore.readActiveRadarIngestJobs();
  const maxActiveRadarJobs = Math.max(1, Number(config.autoIngestMaxActiveJobs || 1));
  const capacityJobs = collectCapacityOccupyingRadarIngestJobs(activeRadarJobs);
  if (capacityJobs.length >= maxActiveRadarJobs) {
    log(`skip auto-ingest radar-backlog=${capacityJobs.length}/${maxActiveRadarJobs}`);
    return [];
  }
  const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
  const activeRadarCompanies = collectActiveRadarIngestCompanies(activeRadarJobs);
  const radarJobCompanies = collectRadarIngestCompanies(await jobStore.readIngestJobSummaries({
    radarOnly: true,
    statuses: ["queued", "running"],
    limit: 500
  }));
  const availableCapacity = Math.max(0, maxActiveRadarJobs - capacityJobs.length);
  const perRunLimit = Math.max(1, Number(config.autoIngestMaxPerRun || 1));
  const entries = state.entries || [];
  const available = candidates.filter(candidate => {
    const name = normalizeCompanyName(candidate.companyName);
    return !activeRadarCompanies.has(name) && !radarJobCompanies.has(name);
  });
  const limit = Math.min(perRunLimit, availableCapacity);
  const selected = available.filter(candidate => shouldAutoIngestCandidate(candidate, entries, config))
    .slice(0, limit).map(candidate => ({ candidate, resumeScheduling: false }));
  if (selected.length < limit && resumeScheduling) {
    const candidate = available.find(item => canResumeExhaustedScheduling(item, entries, config));
    if (candidate) selected.push({ candidate, resumeScheduling: true });
  }
  return selected;
}

function createRunStage(isStopping) {
  return (operation) => {
    if (isStopping?.()) throw Object.assign(new Error("融资雷达正在停止"), { code: "RADAR_WORKER_STOPPING" });
    return operation();
  };
}

function createDraftExpirationService(deps, log, workCoordinator) {
  if (typeof deps.postgresWikiStore?.readFinancingRadarDrafts !== "function"
    || typeof deps.postgresWikiStore.archiveDraftRecord !== "function") return null;
  return createFinancingDraftExpirationService({
    readFinancingRadarDrafts: deps.postgresWikiStore.readFinancingRadarDrafts,
    listExpiredDraftRadarCandidates: deps.postgresWikiStore.listExpiredDraftRadarCandidates,
    readDraftById: deps.readDraftById,
    workCoordinator,
    archiveDraftRecord: deps.postgresWikiStore.archiveDraftRecord,
    appendAuditEvent: deps.stateStore?.appendAuditEvent,
    now: deps.now,
    log,
    isStopping: deps.isStopping
  });
}

async function completeRecoveredFinancingCandidate(
  { reconciler, markCandidateAutoIngest },
  candidate,
  approval,
  jobId,
  config
) {
  let notifyResult = null;
  const ingestResult = {
    ...approval,
    autoApproved: true,
    companyName: candidate.companyName,
    entryTitle: approval.entryTitle || candidate.companyName,
    jobId
  };
  if (config.feishuNotifyEnabled) {
    notifyResult = await reconciler.notifyRadarJobFeishuOnce(candidate, ingestResult, config);
  }
  await markCandidateAutoIngest(candidate, {
    status: "已存在，已入库",
    entryId: approval.entryId,
    entryTitle: approval.entryTitle || candidate.companyName,
    autoIngestStatus: "succeeded",
    autoIngestDisposition: "",
    autoIngestFailureCategory: "",
    autoIngestAt: new Date().toISOString(),
    autoIngestEntryId: approval.entryId,
    autoIngestDraftId: "",
    autoIngestJobId: jobId,
    autoIngestError: "",
    autoIngestNextRetryAt: "",
    autoIngestReviewRecovery: null,
    feishuNotifiedAt: notifyResult?.deliveryStatus === "notified" || notifyResult?.alreadyNotified ? new Date().toISOString() : (candidate.feishuNotifiedAt || ""),
    feishuNotifyResult: notifyResult,
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.PUBLISHED)
  });
}

function findExistingCompany(companyName, entries) {
  return findRadarCompanyEntry(companyName, entries);
}

function createIdentityService(deps, { readReconciledState, writeRadarState, persistCandidate }) {
  return createFinancingCandidateIdentityService({
    ...deps,
    readReconciledState,
    persistCandidate,
    writeRadarState
  });
}

function createManualIngestBacklogReader(jobStore) {
  return async () => {
    const jobs = await jobStore.readIngestJobSummaries({
      manualOnly: true,
      statuses: ["queued", "running"],
      limit: 1
    });
    return jobs.length > 0;
  };
}


module.exports = {
  createFinancingAutoIngestRunner
};
