"use strict";

const path = require("node:path");
const { createApiRouter } = require("../routes/api-router.js");
const { readBodyJson, json } = require("../shared/http-utils.js");
const {
  getCompanyProfileV2Config,
  getDraftReviewRetentionConfig,
  getFinancingRadarDraftPublicationConfig,
  getModelConfig,
  getRuntimeEnvValue
} = require("../shared/runtime-config.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  readIndustryDocumentWorkerHealthSync
} = require("../industry-document/industry-document-worker-health.js");
const {
  readKnowledgeMaintenanceWorkerHealth
} = require("../workflow-runtime/knowledge-maintenance-worker-health.js");
const { readDeploymentInfo } = require("./deployment-info.js");
const { createMcpMemoryRuntime } = require("./server-mcp-memory-runtime.js");
const {
  createUsCompanyProfileRefreshSearchPort
} = require("../crawler/us-company-profile-refresh-search-port.js");

function registerApiRouterService(container, deps = {}) {
  const {
    appendAuditEvent,
    env,
    lifecycle,
    logApi,
    materialArchive,
    paths,
    readAuditEvents,
    resetAll,
    runtimeConfig,
    runtimeRefs,
    sourceArchiveService,
    stateAccess
  } = deps;
  return container.register("apiRouter", (services) => createApiRouter({
    mcpMemoryRuntime: createMcpMemoryRuntime({
      publicUrl: getRuntimeEnvValue("MCP_PUBLIC_URL"),
      findRelated: (kind, id, limit) => (kind === "us_company"
        ? services.retrievalProjectionContractServices.usCompanySimilarityService
        : services.retrievalProjectionContractServices.companySimilarityService
      ).findSimilarCompanies(id, { limit }),
      stores: runtimeRefs.postgresRuntimeStorage?.mcpStores,
      authService: services.authService,
      readBodyJson,
      logApi,
      appendAuditEvent
    }),
    readBodyJson,
    json,
    logApi,
    dataDir: paths.dataDir,
    stateFile: paths.stateFile,
    deploymentInfo: () => readDeploymentInfo(paths.rootDir, {
      runtimeIdentity: {
        commit: getRuntimeEnvValue("ENTERPRISE_WIKI_DEPLOY_COMMIT"),
        ref: getRuntimeEnvValue("ENTERPRISE_WIKI_DEPLOY_REF")
      }
    }),
    readState: stateAccess.readState,
    readClientState: stateAccess.readClientState,
    readClientStateCore: stateAccess.readClientStateCore,
    readEntryPdfBundle: stateAccess.readEntryPdfBundle,
    writeState: stateAccess.writeState,
    readAuditEvents,
    appendAuditEvent,
    resetAll,
    materialArchive,
    getModelConfig,
    getDraftPublicationFreshnessConfig: () => ({
      financingRadarPublicationMaxAgeDays: getFinancingRadarDraftPublicationConfig().maxAgeDays
    }),
    getDraftReviewRetentionConfig: () => getDraftReviewRetentionConfig(env),
    openDeepResearchClient: services.openDeepResearchClient,
    crawlerService: services.researchContractService,
    usCompanyRadarCrawlerService: services.overseasResearchContractService,
    usCompanyProfileRefreshSearchPort: createUsCompanyProfileRefreshSearchPort({
      crawlerService: services.overseasResearchContractService,
      getConfigValue: getRuntimeEnvValue
    }),
    onBeforeUsCompanyRadarHandle: runtimeConfig.refreshRuntimeUsCompanyRadarConfig,
    onUsCompanyRadarConfigSaved: (config) => { runtimeRefs.runtimeUsCompanyRadarConfig = config || {}; },
    qaService: services.qaContractService,
    documentExtractionService: services.researchContractService,
    serveSourceArchiveFile: sourceArchiveService.serveSourceArchiveFile,
    cancelJob: lifecycle.cancelJob,
    signalWithTimeout: lifecycle.signalWithTimeout,
    getJobStatus: lifecycle.getJobStatus,
    cleanupPersistedJobs: lifecycle.cleanupPersistedJobs,
    enqueuePersistedJob: lifecycle.enqueuePersistedJob,
    startBackgroundJob: lifecycle.startBackgroundJob,
    runCancelableJob: lifecycle.runCancelableJob,
    batchIngestQueue: services.contentGenerationContractService,
    ingestService: services.contentGenerationContractService,
    entryWorkflowService: services.entryContractService,
    entryVersionApiService: services.entryContractService,
    entryDirectoryService: services.entryContractService,
    personDuplicateReviewService: services.personContractService,
    entryPresentationJobService: services.entryPresentationContractService,
    companyProfileV2Config: getCompanyProfileV2Config(),
    researchGraphService: services.retrievalProjectionContractServices.researchGraphService,
    contentRelationService: services.retrievalProjectionContractServices.contentRelationService,
    companySimilarityService: services.retrievalProjectionContractServices.companySimilarityService,
    usCompanySimilarityService: services.retrievalProjectionContractServices.usCompanySimilarityService,
    recommendationService: services.retrievalProjectionContractServices.recommendationService,
    wikiSearchService: services.retrievalProjectionContractServices.wikiSearchService,
    sourceIndexService: services.retrievalProjectionContractServices.searchIndexService,
    legalDocumentService: services.legalWorkspaceContractService,
    weeklyFinancingService: services.reportingContractService,
    entityWatchService: services.reportingContractService,
    wikiLintService: services.automationContractService,
    financingRadarAdminService: {
      getStatus: services.automationContractService.getCnRadarStatus,
      saveConfig: services.automationContractService.configureCnRadar,
      runAction: services.automationContractService.runCnRadarAction
    },
    operationRunService: services.controlPlaneContractServices.operationRunService,
    operationRunCommandService: services.controlPlaneContractServices.operationRunCommandService,
    maintenanceEvidenceService: services.controlPlaneContractServices.maintenanceEvidenceService,
    reviewInboxService: services.controlPlaneContractServices.reviewInboxService,
    tokenUsageService: services.controlPlaneContractServices.tokenUsageService,
    runtimeConfigQueryService: services.controlPlaneContractServices.runtimeConfigQueryService,
    runtimeConfigCommandService: services.controlPlaneContractServices.runtimeConfigCommandService,
    investmentFieldTaxonomy,
    postgresWikiStore: runtimeRefs.postgresWikiStore,
    connectorServices: {
      feishu: services.feishuConnector,
      feishuLongConnection: services.feishuLongConnectionService
    },
    authService: services.authService,
    internalApiToken: env.INTERNAL_API_TOKEN || "",
    serviceHealth: () => ({
      openDeepResearch: {
        configured: services.openDeepResearchClient.isEnabled(),
        baseUrl: env.OPEN_DEEP_RESEARCH_API_URL || "",
        assistantId: env.OPEN_DEEP_RESEARCH_ASSISTANT_ID || "open_deep_research"
      },
      industryDocumentWorker: readIndustryDocumentWorkerHealthSync(
        path.join(paths.dataDir, "industry-document-worker-health.json")
      ),
      knowledgeMaintenanceWorker: readKnowledgeMaintenanceWorkerHealth(
        path.join(paths.dataDir, "knowledge-maintenance-worker-health.json"),
        { enabled: env.ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED === "1" }
      )
    }),
    runtimeRefs,
    applicationModuleCatalog: services.applicationModuleCatalog
  }), [
    "openDeepResearchClient",
    "qaContractService",
    "researchContractService",
    "overseasResearchContractService",
    "contentGenerationContractService",
    "entryContractService",
    "personContractService",
    "entryPresentationContractService",
    "retrievalProjectionContractServices",
    "automationContractService",
    "controlPlaneContractServices",
    "legalWorkspaceContractService",
    "reportingContractService",
    "feishuConnector",
    "feishuLongConnectionService",
    "authService",
    "applicationModuleCatalog"
  ]);
}

module.exports = { registerApiRouterService };
