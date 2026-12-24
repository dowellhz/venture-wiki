const { createRadarCoordinationServices } = require("./radar-business-health-service.js");
const { createUsCompanyCandidateProcessingQueueService } = require("./candidate-processing-queue-service.js");
const { createLogger } = require("../shared/logger.js");
const { createUsCompanyAdminActionDispatcher } = require("./admin-action-dispatcher.js");
const { createUsCompanyAdminCandidateActionService } = require("./admin-candidate-action-service.js");
const {
  buildDirectoryMetrics,
  createUsCompanyAdminDirectoryService,
  entryToDirectoryItem
} = require("./admin-directory-service.js");
const { createUsCompanyAdminEnrichmentActionService } = require("./admin-enrichment-action-service.js");
const { createUsCompanyAdminManualEvidenceActionService } = require("./admin-manual-evidence-action-service.js");
const { createUsCompanyAdminScanConfigService, summarizeSourceResults } = require("./admin-scan-config-service.js");
const {
  countChangedIngestCandidates,
  createUsCompanyAdminIngestReconcileService,
  isCandidatePublishedToUsCompany,
  normalizeCompletedIngestResult
} = require("./admin-ingest-reconcile-service.js");
const { createUsCompanyIngestService } = require("./ingest-service.js");
const {
  buildCandidateIngestPayload,
  buildCandidateIngestText,
  buildCandidateVerificationIssues
} = require("./candidate-ingest-payload-service.js");
const {
  isGeneratedUsCompany,
  isStaleLowConfidenceCandidate,
  shouldProcessExistingCandidatesAfterConfigChange
} = require("./candidate-workflow-service.js");
const { DEFAULT_CONFIG, normalizeConfig } = require("./radar-config-service.js");
const { createUsCompanyRadarStateService } = require("./radar-state-service.js");
const { createUsCompanyCandidateCommandService } = require("./candidate-command-service.js");
const { createUsCompanyCandidateRepository } = require("./candidate-repository.js");
const { createUsCompanyCandidateSnapshotRepository } = require("./candidate-snapshot-repository.js");
const { createUsCompanyEvidenceArchiveService } = require("./evidence-archive-service.js");
const { createUsCompanyRadarAutomationService } = require("./radar-automation-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  createUsCompanyExistingFundingUpdateService
} = require("./existing-company-funding-update-service.js");
const {
  createUsCompanyEnrichmentModelRuntimeService
} = require("./enrichment-model-runtime-service.js");

const logger = createLogger({ name: "us-company-radar-admin" });

function createUsCompanyRadarAdminService({
  readState,
  writeState,
  postgresWikiStore = null,
  readIngestJob = null,
  enqueuePersistedJob = null,
  appendAuditEvent = async () => {},
  searchPort = null,
  discoveryService = null,
  enrichmentService = null,
  usCompanyDirectoryStateReader = null,
  profileService = null,
  profileSourceCompletionService = null,
  manualEvidenceUrlService = null,
  fundingParticipantReviewService = null,
  classifyCompanyDirectory = null,
  contentRelationService = null,
  entityIdentityService = null,
  companyProfileV2Options = {},
  pipelineConfig = {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const {
    readGeneratedUsCompanyDirectoryItems,
    readGeneratedUsCompanyEntries
  } = createGeneratedCompanyReaders({
    directoryStateReader: usCompanyDirectoryStateReader,
    store: postgresWikiStore
  });
  const canPublishNatively = () => Boolean(postgresWikiStore?.commitUsCompanyPublish);
  const readEntriesForMatching = () => readGeneratedUsCompanyEntries({ matchingOnly: true });
  const { scanLease, businessHealth, healthAlerts } = createRadarCoordinationServices({ store: postgresWikiStore, audit });
  const processingQueue = enqueuePersistedJob ? createUsCompanyCandidateProcessingQueueService({ enqueuePersistedJob }) : null;
  const radarStateService = createUsCompanyRadarStateService({
    readState,
    writeState,
    postgresWikiStore,
    appendAuditEvent
  });
  const usCompanyIngestService = createUsCompanyIngestService({
    pipelineConfig,
    usCompanyStore: postgresWikiStore,
    profileService,
    profileSourceCompletionService,
    fundingParticipantReviewService,
    classifyCompanyDirectory,
    enqueueRelationProjection: contentRelationService?.enqueueUsCompany
      ? (companyId, options) => contentRelationService.enqueueUsCompany(companyId, options)
      : null,
    appendAuditEvent,
    resolveEntityBeforeCreate: entityIdentityService?.resolveBeforeCreate || null,
    projectPublishedIdentity: entityIdentityService?.projectPublishedUsCompany || null,
    companyProfileV2Options
  });
  const readRadarState = radarStateService.readRadarState;
  const writeRadarState = radarStateService.writeRadarState;
  const allowSnapshotFallback = postgresWikiStore?.isEnabled?.() !== true;
  const candidateRepository = createUsCompanyCandidateRepository({
    candidateStore: postgresWikiStore,
    fallbackRepository: allowSnapshotFallback
      ? createUsCompanyCandidateSnapshotRepository({ readRadarState, writeRadarState })
      : null,
    allowSnapshotFallback
  });
  const candidateCommandService = createUsCompanyCandidateCommandService({ repository: candidateRepository });
  const { archiveExpiredEvidence } = createUsCompanyEvidenceArchiveService({
    readInput: postgresWikiStore?.readUsCompanyEvidenceArchiveInput,
    executeCommand: candidateCommandService.execute,
    audit
  });
  const ingestReconcileService = createUsCompanyAdminIngestReconcileService({
    readIngestJob,
    writeRadarState,
    audit,
    readGeneratedUsCompanyEntries
  });
  const {
    findGeneratedEntryForCandidate,
    reconcileCandidateWorkflowStates,
    reconcileIngestJobs,
    resetStaleRunningCandidates
  } = ingestReconcileService;
  const existingFundingUpdateService = createUsCompanyExistingFundingUpdateService({
    store: postgresWikiStore,
    enqueueRelationProjection: contentRelationService?.enqueueUsCompany
      ? (companyId, options) => contentRelationService.enqueueUsCompany(companyId, options)
      : null,
    appendAuditEvent
  });
  const automationService = createUsCompanyRadarAutomationService({
    appendAuditEvent,
    archiveExpiredEvidenceInline: allowSnapshotFallback,
    canPublishNatively,
    findGeneratedEntryForCandidate,
    publishCandidateNatively,
    persistCandidatePublishCheckpoint: (candidate, options) => candidateRepository.save(candidate, {
      ...options,
      allowCreate: true
    }),
    updateExistingCompanyFromCandidate: existingFundingUpdateService.updateFromCandidate,
    log: logUsCompanyRadarAdmin
  });
  const applyAutomation = automationService.applyAutomation;
  const directoryService = createUsCompanyAdminDirectoryService({
    readBusinessHealth: businessHealth.readHealth,
    readRadarState,
    readRadarStatusState: postgresWikiStore?.readUsCompanyRadarStatusState
      ? (options) => postgresWikiStore.readUsCompanyRadarStatusState(options)
      : null,
    reconcileIngestJobs,
    resetStaleRunningCandidates,
    readGeneratedUsCompanyDirectoryItems,
    readDiscoveryEventMetrics: postgresWikiStore?.readDiscoveryEventMetrics
      ? () => postgresWikiStore.readDiscoveryEventMetrics()
      : null,
    readDiscoveryQueryLedger: postgresWikiStore?.readDiscoveryQueryLedger
      ? () => postgresWikiStore.readDiscoveryQueryLedger()
      : null,
    readDiscoverySourceHealth: postgresWikiStore?.readDiscoverySourceHealth
      ? () => postgresWikiStore.readDiscoverySourceHealth()
      : null,
    isGeneratedUsCompany
  });
  const { getDirectory, getStatus, getWorkerStatus } = directoryService;
  const enrichmentActionService = createUsCompanyAdminEnrichmentActionService({
    readRadarState, writeRadarState, getStatus, audit, enrichmentService, readEntriesForMatching, applyAutomation,
    prepareEnrichmentExecution: createUsCompanyEnrichmentModelRuntimeService({ repository: candidateRepository }).prepare,
    getSearchRuntimeRevision: searchPort?.getSearchRuntimeRevision || (() => "unconfigured"),
    log: logUsCompanyRadarAdmin
  });
  const {
    addManualCompany,
    enrichCandidateAction,
    enrichCandidateList,
    enrichPendingCandidates
  } = enrichmentActionService;
  const { submitEvidenceUrls } = createUsCompanyAdminManualEvidenceActionService({
    readRadarState,
    writeRadarState,
    getStatus,
    audit,
    manualEvidenceUrlService,
    enrichCandidateAction
  });
  const scanConfigService = createUsCompanyAdminScanConfigService({
    readRadarState,
    writeRadarState,
    getStatus,
    audit,
    searchPort,
    discoveryService,
    enrichCandidateList,
    enrichPendingCandidates,
    enqueueCandidateProcessing: processingQueue?.enqueue,
    acquireScanLease: scanLease ? () => scanLease.acquire("scan") : null,
    applyAutomation,
    readDiscoveryEventMetrics: postgresWikiStore?.readDiscoveryEventMetrics
      ? () => postgresWikiStore.readDiscoveryEventMetrics()
      : null,
    readDiscoverySourceHealth: postgresWikiStore?.readDiscoverySourceHealth
      ? () => postgresWikiStore.readDiscoverySourceHealth()
      : null
  });
  const {
    processExistingCandidatesAfterConfigChange,
    processPendingDiscoveryEvents,
    runManualScan,
    saveConfig,
    setEnabled,
    testSearch
  } = scanConfigService;
  const candidateActionService = createUsCompanyAdminCandidateActionService({
    readRadarState,
    writeRadarState,
    getStatus,
    audit,
    postgresWikiStore,
    canPublishNatively,
    publishCandidateNatively,
    isCandidatePublishedToUsCompany,
    candidateCommandService
  });
  const {
    archiveCandidate,
    archiveStaleLowConfidence,
    confirmChinaCompany,
    confirmLinkExisting,
    createIngestJob,
    deleteCompany,
    resetEntityIdentity,
    restoreChinaCompany
  } = candidateActionService;

  const { reconcileIngestJobsAction, recoverCandidatesAction } = createRecoveryActions({
    ingestReconcileService, getStatus, readRadarState, reconcileCandidateWorkflowStates,
    resetStaleRunningCandidates, reconcileIngestJobs
  });

  const { runAction } = createUsCompanyAdminActionDispatcher({
    runManualScan,
    addManualCompany,
    setEnabled,
    enrichCandidateAction,
    submitEvidenceUrls,
    enrichPendingCandidates,
    processExistingCandidatesAfterConfigChange,
    confirmLinkExisting,
    createIngestJob,
    reconcileIngestJobsAction,
    recoverCandidatesAction,
    processPendingDiscoveryEvents,
    archiveCandidate,
    archiveStaleLowConfidence,
    confirmChinaCompany,
    resetEntityIdentity,
    restoreChinaCompany
  });
  async function publishCandidateNatively(candidate = {}, meta = {}) {
    return usCompanyIngestService.publishCandidate(candidate, {
      ...meta,
      source: "us_company_radar",
      actor: meta.actor || "US radar",
      updatedAt: meta.updatedAt || new Date().toISOString(),
      reason: "US radar native publish"
    });
  }

  return {
    getDirectory,
    getStatus,
    getWorkerStatus,
    archiveExpiredEvidence,
    recordWorkerHeartbeat: businessHealth.recordHeartbeat,
    readBusinessHealth: businessHealth.readHealth,
    reconcileHealthAlerts: async (status) => {
      const health = (status || await getStatus()).discoveryHealth;
      if (health?.observationComplete === false) return { skipped: true, reason: "health_observation_unavailable" };
      return healthAlerts?.reconcile(health?.alerts || []);
    },
    saveConfig,
    testSearch,
    runAction,
    deleteCompany,
    runManualScan,
    reconcileIngestJobs
  };
}

function createGeneratedCompanyReaders({ directoryStateReader, store }) {
  async function readGeneratedUsCompanyEntries(options) {
    if (isNativeUsCompanyStoreEnabled(store)) return store.readUsCompanyRecords(options);
    if (directoryStateReader?.readGeneratedUsCompanyEntries) {
      return directoryStateReader.readGeneratedUsCompanyEntries();
    }
    return [];
  }
  return {
    readGeneratedUsCompanyEntries,
    async readGeneratedUsCompanyDirectoryItems() {
      const entries = isNativeUsCompanyStoreEnabled(store) && store.readUsCompanyDirectoryRecords
        ? await store.readUsCompanyDirectoryRecords()
        : await readGeneratedUsCompanyEntries();
      return entries.map(entryToDirectoryItem).filter(Boolean);
    }
  };
}

function createRecoveryActions({
  ingestReconcileService,
  getStatus,
  readRadarState,
  reconcileCandidateWorkflowStates,
  resetStaleRunningCandidates,
  reconcileIngestJobs
}) {
  const reconcileIngestJobsAction = (payload = {}) => (
    ingestReconcileService.reconcileIngestJobsAction(payload, getStatus, readRadarState)
  );
  async function recoverCandidatesAction(payload = {}) {
    const before = await readRadarState({ candidatesOnly: true });
    const workflowRecovered = await reconcileCandidateWorkflowStates(before);
    const runningRecovered = await resetStaleRunningCandidates(workflowRecovered);
    const after = await reconcileIngestJobs(runningRecovered);
    const changed = countChangedIngestCandidates(before.candidates, after.candidates);
    return {
      ...(payload.summaryOnly ? { ok: true } : await getStatus()),
      action: "recover-candidates",
      message: changed ? `已恢复 ${changed} 个 US 雷达候选状态。` : "US 雷达候选状态正常。",
      recovered: changed
    };
  }
  return { reconcileIngestJobsAction, recoverCandidatesAction };
}

function logUsCompanyRadarAdmin(message = "") {
  logger.info(message);
}

function isNativeUsCompanyStoreEnabled(store = null) {
  if (!store?.readUsCompanyRecords) return false;
  return typeof store.isEnabled === "function" ? Boolean(store.isEnabled()) : true;
}

module.exports = {
  buildCandidateIngestPayload,
  buildCandidateIngestText,
  buildCandidateVerificationIssues,
  buildDirectoryMetrics,
  countChangedIngestCandidates,
  createUsCompanyRadarAdminService,
  DEFAULT_CONFIG,
  isGeneratedUsCompany,
  isNativeUsCompanyStoreEnabled,
  isStaleLowConfidenceCandidate,
  normalizeCompletedIngestResult,
  summarizeSourceResults,
  shouldProcessExistingCandidatesAfterConfigChange,
  normalizeConfig
};
