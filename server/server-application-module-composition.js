"use strict";

const { composeApplicationModules } = require("../core/application-composition.js");
const { Result } = require("../shared/result.js");
const {
  getCompanyProfileV2Config, getCrawlerConfig, getEditableRuntimeConfig,
  getModelConfig, getRuntimeEnvValue, getPipelineRecoveryConfig,
  updateRuntimeEnvConfig
} = require("../shared/runtime-config.js");
const { createStateUpdateService } = require("../storage/state/state-update-service.js");
const { createFinancingRadarAdminService } = require("../radar-company/admin-service.js");
const { createUsCompanyRuntimeProfileService } = require("../us-company/profile-runtime-composition.js");
const { createUsCompanyProfileRefreshSearchPort } = require("../crawler/us-company-profile-refresh-search-port.js");
const { createUsCompanyRadarSearchPortFromCrawler } = require("../crawler/us-company-radar-search-port.js");
const {
  createFundingParticipantReviewAiService
} = require("../shared-company/funding/funding-participant-review-ai-service.js");
const {
  createCompanyProfileV2RuntimeOptions
} = require("../shared-company/company-profile-mode-service.js");
const {
  createLocalUsCompanyDirectoryStateReader
} = require("../storage/local/us-company-directory-state-reader.js");
const {
  US_COMPANY_MODULE_CAPABILITIES,
  createUsCompanyModule
} = require("../us-company/module.js");
const { createUsCompanyRadarRuntimeServices } = require("../us-company/radar-runtime-services.js");
const {
  createUsCompanyFundingParticipantReviewService
} = require("../us-company/funding/funding-participant-review-service.js");
const {
  ENTITY_IDENTITY_MODULE_CAPABILITIES,
  createEntityIdentityModule
} = require("../identity/module.js");
const { ENTRY_MODULE_CAPABILITIES, createEntryModule } = require("../entry/module.js");
const {
  QUALITY_DECISION_MODULE_CAPABILITIES,
  createQualityDecisionModule
} = require("../quality/module.js");
const {
  RETRIEVAL_QA_MODULE_CAPABILITIES,
  createRetrievalQaModule
} = require("../qa/module.js");
const {
  RESEARCH_MODULE_CAPABILITIES,
  createResearchModule
} = require("../research/module.js");
const {
  CONTENT_GENERATION_MODULE_CAPABILITIES,
  createContentGenerationModule
} = require("../ingest/module.js");
const { createControlPlaneModule } = require("../control-plane/module.js");
const { PERSON_MODULE_CAPABILITIES, createPersonModule } = require("../person/module.js");
const { createServerControlPlaneCapabilities } = require("./server-control-plane-capabilities.js");
const { REPORTING_MODULE_CAPABILITIES, createReportingModule } = require("../report/module.js");
const { createWeeklyFinancingJobContract } = require("../weekly-financing/public.js");
const { createEntityWatchService } = require("../entity-watch/entity-watch-service.js");
const {
  createDeferredWikiLintPort,
  createRetrievalContentRelationPort,
  createRetrievalSearchIndexPort,
  createRetrievalWikiSearchPort
} = require("./server-automation-retrieval-capabilities.js");
const { createDeferredLegalWorkspacePort } = require("./server-legal-workspace-capability.js");
const { createDeferredWeeklyFinancingPort } = require("./server-reporting-api-capabilities.js");
const {
  createDeferredEntryLookupReader,
  createDeferredEntryVersionApi,
  createEntryDetailReader,
  createEntryDirectoryReader,
  createEntryReviewDraftReader
} = require("./server-entry-query-capabilities.js");
const { createDeferredPersonDuplicateReviewPort } = require("./server-person-application-capabilities.js");
const {
  AUTOMATION_MODULE_CAPABILITIES,
  createAutomationModule
} = require("../automation/module.js");
const {
  WORKFLOW_RUNTIME_MODULE_CAPABILITIES,
  createWorkflowRuntimeModule
} = require("../workflow-runtime/module.js");

async function createServerApplicationModuleCatalog({
  container,
  stateAccess,
  runtimeRefs,
  lifecycle,
  appendAuditEvent,
  rootDir,
  modules,
  capabilities = {}
} = {}) {
  const selectedModules = modules === undefined ? [
    createEntityIdentityModule(),
    createQualityDecisionModule(),
    createRetrievalQaModule(),
    createResearchModule(),
    createContentGenerationModule(),
    createWorkflowRuntimeModule({ role: "job-control" }),
    createControlPlaneModule(), createPersonModule(),
    createAutomationModule(),
    createReportingModule({
      role: "api",
      weeklyFinancingJobContract: createWeeklyFinancingJobContract()
    }),
    createEntryModule(),
    createUsCompanyModule({ pipelineConfig: getPipelineRecoveryConfig() })
  ] : modules;
  const serverCapabilities = buildServerApplicationModuleCapabilities({
    container,
    stateAccess,
    runtimeRefs,
    lifecycle,
    appendAuditEvent,
    rootDir
  });
  return composeApplicationModules({
    capabilities: { ...serverCapabilities, ...capabilities },
    modules: selectedModules
  });
}

function buildServerApplicationModuleCapabilities({
  container,
  stateAccess,
  runtimeRefs,
  lifecycle,
  appendAuditEvent,
  rootDir
} = {}) {
  const capability = US_COMPANY_MODULE_CAPABILITIES;
  const identityCapability = ENTITY_IDENTITY_MODULE_CAPABILITIES;
  const entryCapability = ENTRY_MODULE_CAPABILITIES;
  const qualityCapability = QUALITY_DECISION_MODULE_CAPABILITIES;
  const qaCapability = RETRIEVAL_QA_MODULE_CAPABILITIES;
  const researchCapability = RESEARCH_MODULE_CAPABILITIES;
  const contentGenerationCapability = CONTENT_GENERATION_MODULE_CAPABILITIES;
  const automationCapability = AUTOMATION_MODULE_CAPABILITIES;
  const workflowRuntimeCapability = WORKFLOW_RUNTIME_MODULE_CAPABILITIES;
  const reportingCapability = REPORTING_MODULE_CAPABILITIES;
  const repository = runtimeRefs?.postgresWikiStore || null;
  const allowLocalStateFallback = repository?.isEnabled?.() !== true;
  const crawlerService = container.get("usCompanyRadarCrawlerService");
  const radarSearchPort = createUsCompanyRadarSearchPortFromCrawler({ crawlerService });
  const cnResearchCrawler = container.get("crawlerService") || unavailableSearchProvider("CN Chromium");
  const overseasResearchCrawler = crawlerService || unavailableSearchProvider("overseas Bing");
  const modelAnalysisService = container.get("modelAnalysisService");
  const contentRelationService = container.get("contentRelationService");
  const researchGraphService = container.get("researchGraphService");
  const recommendationRuntime = container.get("recommendationRuntime");
  const vectorStore = container.get("vectorStore");
  const embeddingService = container.get("embeddingRagService");
  const companyEvidenceService = container.get("companyEvidenceService");
  const entryDetailQueryService = createEntryDetailReader({
    repository, stateAccess, companyEvidenceService
  });
  const cnRadarAdminService = createFinancingRadarAdminService({
    rootDir,
    readState: stateAccess.readState,
    stateUpdateService: createStateUpdateService({
      readState: stateAccess.readState,
      writeState: stateAccess.writeState,
      appendAuditEvent
    }),
    postgresWikiStore: repository,
    getEditableRuntimeConfig,
    getModelConfig,
    getRuntimeCrawlerConfig: getCrawlerConfig,
    updateRuntimeEnvConfig,
    appendAuditEvent,
    crawlerService: cnResearchCrawler
  });
  const radarRuntime = createUsCompanyRadarRuntimeServices({
    searchPort: radarSearchPort, repository, modelAnalysisService, appendAuditEvent
  });
  const fundingParticipantReviewAiService = createFundingParticipantReviewAiService({
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout: lifecycle.signalWithTimeout,
    isAbortError: lifecycle.isAbortError
  });
  const fundingParticipantReviewService = createUsCompanyFundingParticipantReviewService({
    reviewCompanyFunding: fundingParticipantReviewAiService.reviewCompanyFunding,
    appendAuditEvent
  });
  return {
    [identityCapability.REPOSITORY]: repository,
    [qualityCapability.READER]: {
      readLatestDecision: (message) => repository?.readLatestEntryQualityDecision?.(message) || null
    },
    [qaCapability.ENGINE]: container.get("qaService") || {
      answerQuestion: async () => ({ ok: false, error: "QA service unavailable" })
    },
    [qaCapability.LEGAL_WORKSPACE]: createDeferredLegalWorkspacePort(container),
    [qaCapability.RELATION]: createRetrievalContentRelationPort(contentRelationService, repository),
    [qaCapability.RESEARCH_GRAPH]: researchGraphService || null,
    [qaCapability.RECOMMENDATION]: recommendationRuntime?.recommendationService || null,
    [qaCapability.SEARCH_INDEX]: createRetrievalSearchIndexPort(vectorStore),
    [qaCapability.WIKI_SEARCH]: createRetrievalWikiSearchPort({
      appendAuditEvent,
      postgresWikiStore: repository,
      vectorStore,
      embeddingService
    }),
    [qaCapability.COMPANY_SIMILARITY]: recommendationRuntime?.companySimilarityService || null,
    [qaCapability.US_COMPANY_SIMILARITY]: recommendationRuntime?.usCompanySimilarityService || null,
    [researchCapability.CN_SEARCH]: cnResearchCrawler,
    [researchCapability.OVERSEAS_SEARCH]: overseasResearchCrawler,
    [researchCapability.PAGE_FETCHER]: cnResearchCrawler,
    [researchCapability.DOCUMENT_EXTRACTOR]: createDeferredDocumentExtractor(container),
    [contentGenerationCapability.BATCH_QUEUE]: container.get("batchIngestQueue")
      || unavailableBatchIngestQueue(),
    [contentGenerationCapability.INGEST_PORT]: createDeferredIngestPort(container),
    [contentGenerationCapability.INDUSTRY_DOCUMENT_PORT]: createDeferredIndustryDocumentPort(runtimeRefs),
    [contentGenerationCapability.MEETING_PREP_PORT]: createDeferredMeetingPrepPort(runtimeRefs),
    [contentGenerationCapability.MEETING_SUM_PORT]: createDeferredMeetingSumPort(runtimeRefs),
    [contentGenerationCapability.PRESENTATION_PORT]: createDeferredPresentationPort(runtimeRefs),
    [workflowRuntimeCapability.JOB_CONTROL]: createWorkflowJobControl(lifecycle),
    ...createServerControlPlaneCapabilities({ container }),
    [PERSON_MODULE_CAPABILITIES.DUPLICATE_REVIEW]: createDeferredPersonDuplicateReviewPort(container),
    [automationCapability.CN_RADAR_ADMIN]: cnRadarAdminService,
    [automationCapability.WIKI_LINT]: createDeferredWikiLintPort(container, repository),
    [reportingCapability.ENTRY_PDF_RENDERER]: createDeferredEntryPdfRenderer(container),
    [reportingCapability.ENTITY_WATCH]: createEntityWatchService({ repository }),
    [reportingCapability.JOB_ENQUEUE]: lifecycle?.enqueuePersistedJob
      || (async () => Result.fail("报告持久任务队列未启用", { unavailable: true })),
    [reportingCapability.WEEKLY_FINANCING]: createDeferredWeeklyFinancingPort(container),
    [entryCapability.WORKFLOW]: {
      approveDraft: (message) => container.get("entryWorkflowService").approveDraft(message),
      rejectDraft: (message) => container.get("entryWorkflowService").rejectDraft(message),
      autoFixDraft: (message) => container.get("entryWorkflowService").autoFixDraft(message),
      regenerateEntryDraft: (message, context) => (
        container.get("entryWorkflowService").regenerateEntryDraft(message, context)
      ),
      deleteEntry: (message) => container.get("entryWorkflowService").deleteEntry(message),
      removeEntrySourceRef: (message) => container.get("entryWorkflowService").removeEntrySourceRef(message),
      ignoreEntrySourceWarning: (message) => container.get("entryWorkflowService").ignoreEntrySourceWarning(message)
    },
    [entryCapability.VERSION_API]: createDeferredEntryVersionApi(container),
    [entryCapability.LOOKUP_READER]: createDeferredEntryLookupReader(container),
    [entryCapability.DIRECTORY_READER]: createEntryDirectoryReader(repository),
    [entryCapability.REVIEW_DRAFT_READER]: createEntryReviewDraftReader(stateAccess),
    [entryCapability.DETAIL_READER]: entryDetailQueryService,
    [capability.AUDIT]: { record: appendAuditEvent },
    [capability.CLASSIFIER]: bindOptional(modelAnalysisService, "classifyCompanyDirectory"),
    [capability.CONTENT_RELATION]: contentRelationService,
    [capability.CRAWLER]: crawlerService,
    [capability.RADAR_SEARCH]: radarSearchPort,
    [capability.DIRECTORY_READER]: allowLocalStateFallback
      ? createLocalUsCompanyDirectoryStateReader({
        readState: stateAccess.readState,
        appendAuditEvent
      })
      : null,
    [capability.DISCOVERY]: radarRuntime.discoveryService,
    [capability.ENRICHMENT]: radarRuntime.enrichmentService,
    [capability.FUNDING_PARTICIPANT_REVIEW]: fundingParticipantReviewService,
    [capability.INGEST_JOB_READER]: (jobId, options = {}) => (
      lifecycle.getJobStatus?.({ jobId, ...options })
    ),
    [capability.JOB_ENQUEUE]: lifecycle.enqueuePersistedJob || null,
    [capability.PROFILE]: createUsCompanyRuntimeProfileService({ getModelConfig, readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent }),
    [capability.PROFILE_REFRESH_SEARCH]: createUsCompanyProfileRefreshSearchPort({
      searchPort: radarSearchPort, getConfigValue: getRuntimeEnvValue
    }),
    [capability.PROFILE_OPTIONS]: createCompanyProfileV2RuntimeOptions({
      config: getCompanyProfileV2Config(),
      appendAuditEvent,
      library: "overseas"
    }),
    [capability.REPOSITORY]: repository,
    [capability.STATE]: {
      read: allowLocalStateFallback ? stateAccess.readState : null,
      write: allowLocalStateFallback ? stateAccess.writeState : null
    }
  };
}

function createDeferredEntryPdfRenderer(container) {
  return Object.freeze({
    renderEntryPdf: (...args) => container.get("entryPdfService").renderEntryPdf(...args)
  });
}

function createDeferredDocumentExtractor(container) {
  return Object.freeze({
    extractFile: (...args) => container.get("documentExtractionService").extractFile(...args)
  });
}

function createDeferredIngestPort(container) {
  const call = (method, args) => container.get("ingestService")[method](...args);
  return Object.freeze({
    ingestMaterials: (...args) => call("ingestMaterials", args),
    researchCompany: (...args) => call("researchCompany", args)
  });
}

function createDeferredIndustryDocumentPort(runtimeRefs = {}) {
  const service = (name) => runtimeRefs.industryDocumentRuntime?.[name] || null;
  const invoke = (serviceName, method, args) => {
    const target = service(serviceName);
    return typeof target?.[method] === "function"
      ? target[method](...args)
      : Result.fail("行业文档生成能力未启用", { unavailable: true });
  };
  const prepare = (serviceName, payload) => {
    const payloadService = service(serviceName)?.jobPayloadService;
    return typeof payloadService?.prepare === "function"
      ? payloadService.prepare(payload)
      : Result.ok({ payload });
  };
  return Object.freeze({
    createPaperAnalysis: (...args) => invoke("paperWorkflowService", "createPaperAnalysis", args),
    retryPaperAnalysis: (...args) => invoke("paperWorkflowService", "retryPaperAnalysis", args),
    preparePaperPayload: (payload) => prepare("paperWorkflowService", payload),
    readPaper: (...args) => invoke("paperWorkflowService", "readPaper", args),
    isPaperAnalysisReady: () => {
      const target = service("paperWorkflowService");
      return typeof target?.isAnalysisReady !== "function" || target.isAnalysisReady();
    },
    createProspectusAnalysis: (...args) => invoke(
      "prospectusWorkflowService", "createProspectusAnalysis", args
    ),
    retryProspectusAnalysis: (...args) => invoke(
      "prospectusWorkflowService", "retryProspectusAnalysis", args
    ),
    prepareProspectusPayload: (payload) => prepare("prospectusWorkflowService", payload),
    readProspectus: (...args) => invoke("prospectusWorkflowService", "readProspectus", args)
  });
}

function createDeferredMeetingSumPort(runtimeRefs = {}) {
  const invoke = (method, args) => {
    const target = runtimeRefs.meetingSumRuntime;
    return typeof target?.[method] === "function"
      ? target[method](...args)
      : Result.fail("会议纪要能力未启用", { unavailable: true });
  };
  return Object.freeze({
    generate: (...args) => invoke("generate", args),
    read: (...args) => invoke("read", args),
    readByRequestId: (...args) => invoke("readByRequestId", args),
    listVersions: (...args) => invoke("listVersions", args),
    renderPdf: (...args) => invoke("renderPdf", args)
  });
}

function createDeferredMeetingPrepPort(runtimeRefs = {}) {
  const invokeService = (method, args) => {
    const target = runtimeRefs.meetingPrepService;
    return typeof target?.[method] === "function"
      ? target[method](...args)
      : Result.fail("会前研究能力未启用", { unavailable: true, status: 503 });
  };
  const parseRequest = (...args) => {
    const target = runtimeRefs.meetingPrepModelService;
    return typeof target?.parse === "function"
      ? target.parse(...args)
      : Result.fail("会前研究指令解析能力未启用", { unavailable: true, status: 503 });
  };
  const renderBriefPdf = (...args) => {
    const target = runtimeRefs.meetingPrepPdfService;
    return typeof target?.renderBriefPdf === "function"
      ? target.renderBriefPdf(...args)
      : Result.fail("会前研究 PDF 能力未启用", { unavailable: true, status: 503 });
  };
  return Object.freeze({
    parseRequest,
    generate: (...args) => invokeService("generate", args),
    getLatest: (...args) => invokeService("getLatest", args),
    listByCompany: (...args) => invokeService("listByCompany", args),
    renderBriefPdf
  });
}

function createDeferredPresentationPort(runtimeRefs = {}) {
  const invoke = (method, args) => {
    const target = runtimeRefs.entryPresentationJobService;
    return typeof target?.[method] === "function"
      ? target[method](...args)
      : Result.fail("PPT 生成能力未启用", { unavailable: true, status: 503 });
  };
  return Object.freeze({
    ensurePresentation: (...args) => invoke("ensurePresentation", args),
    invalidateEntry: (...args) => invoke("invalidateEntry", args),
    readPresentationStatus: (...args) => invoke("readPresentationStatus", args),
    readPresentationDownload: (...args) => invoke("readPresentationDownload", args)
  });
}

function createWorkflowJobControl(lifecycle = {}) {
  return Object.freeze({
    cancel: (message) => typeof lifecycle.cancelJob === "function"
      ? lifecycle.cancelJob(message)
      : { ok: false, error: "任务取消服务未启用", unavailable: true },
    cleanup: (message) => typeof lifecycle.cleanupPersistedJobs === "function"
      ? lifecycle.cleanupPersistedJobs(message)
      : { ok: false, error: "任务清理未启用", unavailable: true },
    enqueue: (message = {}) => typeof lifecycle.enqueuePersistedJob === "function"
      ? lifecycle.enqueuePersistedJob(message.jobId, {
          type: message.type,
          payload: message.payload
        })
      : { ok: false, error: "持久任务队列未启用", unavailable: true },
    readStatus: (message) => typeof lifecycle.getJobStatus === "function"
      ? lifecycle.getJobStatus(message)
      : { ok: false, error: "任务状态服务未启用", unavailable: true }
  });
}

function bindOptional(service, method) {
  if (typeof service?.[method] !== "function") return null;
  return (...args) => service[method](...args);
}

function unavailableSearchProvider(label) {
  return {
    fetchConfiguredSearchInfo: async () => ({
      pages: [], urls: [], providers: [], unavailable: true, error: `${label} search unavailable`
    })
  };
}

function unavailableBatchIngestQueue() {
  return {
    submitBatch: async () => ({ ok: false, error: "批量导入队列未启用" }),
    getBatchStatus: async () => ({ ok: false, error: "批量导入队列未启用" }),
    listRecentBatches: async () => ({ ok: false, error: "批量导入队列未启用", batches: [] })
  };
}

module.exports = {
  buildServerApplicationModuleCapabilities,
  createServerApplicationModuleCatalog
};
