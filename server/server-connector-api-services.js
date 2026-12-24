const { createMcpMemoryRuntime } = require("./server-mcp-memory-runtime.js");
const path = require("node:path");
const { readBodyJson, json } = require("../shared/http-utils.js");
const {
  getModelConfig,
  getRuntimeEnvValue,
  getEditableRuntimeConfig,
  updateRuntimeEnvConfig,
  checkRuntimeConfigConsistency,
  getRawFeishuConnections,
  getFeishuIntentModelConfig,
  getCompanyProfileV2Config,
  getFinancingRadarDraftPublicationConfig,
  getDraftReviewRetentionConfig
} = require("../shared/runtime-config.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { createFeishuConnector } = require("../connectors/feishu-connector.js");
const {
  createFeishuConnectorProjectionReader
} = require("../connectors/feishu/connector-state-projection-reader.js");
const { createFeishuIntentRouterService, buildCompanyHints } = require("../connectors/feishu/feishu-intent-router-service.js");
const { createFeishuLongConnectionService } = require("../connectors/feishu-long-connection-service.js");
const { createMeetingPrepModelService } = require("../meeting-prep/meeting-prep-model-service.js");
const { createMeetingPrepPdfService } = require("../meeting-prep/meeting-prep-pdf-service.js");
const { createServerMeetingPrepService } = require("./server-meeting-prep-runtime.js");
const { createMeetingSumRuntime } = require("../routes/meeting-sum-runtime-factory.js");
const { getConfiguredFeishuConnectionsForBroadcast, getFeishuConfig: normalizeFeishuConfig } = require("../connectors/feishu/config.js");
const { createApiRouter } = require("../routes/api-router.js");
const { createAuthService } = require("../auth/auth-service.js");
const { createEntryPdfService } = require("../report/entry-pdf-service.js");
const { createEntryPresentationJobService } = require("../report/pptx/entry-presentation-job-service.js");
const { createPresentationArtifactStore } = require("../storage/presentation/presentation-artifact-store.js");
const { createPresentationMetadataStore } = require("../storage/presentation/presentation-metadata-store.js");
const { createEntryPresentationRepository } = require("../storage/presentation/entry-presentation-repository.js");
const { readDeploymentInfo } = require("./deployment-info.js");
const {
  readIndustryDocumentWorkerHealthSync
} = require("../industry-document/industry-document-worker-health.js");

function registerConnectorApiServices(container, deps = {}) {
  const {
    env = process.env,
    paths,
    stateAccess,
    runtimeConfig,
    sourceArchiveService,
    researchWikiLintFinding,
    runtimeRefs,
    appendAuditEvent,
    readAuditEvents,
    resetAll,
    materialArchive,
    lifecycle,
    logApi
  } = deps;

  function getRuntimeFeishuConfig(options = {}) {
    return normalizeFeishuConfig({ ...options, connections: getRawFeishuConnections() });
  }

  function getRuntimeFeishuConnectionsForBroadcast() {
    return getConfiguredFeishuConnectionsForBroadcast(getRawFeishuConnections());
  }

  container
    .register("feishuIntentRouterService", () => createFeishuIntentRouterService({
      getModelConfig,
      intentModelConfig: getFeishuIntentModelConfig,
      appendAuditEvent,
      readCompanyHints: createFeishuCompanyHintReader({ postgresWikiStore: runtimeRefs.postgresWikiStore }),
      signalWithTimeout: lifecycle.signalWithTimeout,
      now: deps.now
    }))
    .register("meetingPrepModelService", () => createMeetingPrepModelService({
      getConfig: () => getFeishuIntentModelConfig(getModelConfig()),
      appendAuditEvent,
      signalWithTimeout: lifecycle.signalWithTimeout,
      now: deps.now
    }))
    .register("meetingPrepService", ({ postgresWikiStore, crawlerService, openDeepResearchClient, meetingPrepModelService }) => (
      createServerMeetingPrepService({
        postgresWikiStore,
        repository: runtimeRefs.postgresRuntimeStorage?.meetingPrepRepository,
        crawlerService,
        openDeepResearchClient,
        modelService: meetingPrepModelService,
        auditService: appendAuditEvent,
        now: deps.now
      })
    ), ["postgresWikiStore", "crawlerService", "openDeepResearchClient", "meetingPrepModelService"])
    .register("meetingPrepPdfService", () => createMeetingPrepPdfService({ now: deps.now }))
    .register("meetingSumRuntime", ({
      postgresWikiStore,
      documentExtractionService,
      crawlerService,
      openDeepResearchClient
    }) => {
      const runtime = createMeetingSumRuntime({
        postgresWikiStore,
        repository: runtimeRefs.postgresRuntimeStorage?.meetingSumRepository,
        documentExtractionService,
        crawlerService,
        openDeepResearchClient,
        appendAuditEvent,
        getModelConfig,
        signalWithTimeout: lifecycle.signalWithTimeout,
        now: deps.now
      });
      runtimeRefs.meetingSumRuntime = runtime;
      return runtime;
    }, ["postgresWikiStore", "documentExtractionService", "crawlerService", "openDeepResearchClient"])
    .register("entryPdfService", () => createEntryPdfService({ readEntryPdfBundle: stateAccess.readEntryPdfBundle }))
    .register("presentationArtifactStore", () => createPresentationArtifactStore({ dataDir: paths.dataDir }))
    .register("entryPresentationRepository", ({ postgresWikiStore }) => createEntryPresentationRepository({
      postgresStore: postgresWikiStore,
      localStore: stateAccess.isPostgresStorageEnabled()
        ? null
        : createPresentationMetadataStore({ dataDir: paths.dataDir, readState: stateAccess.readState })
    }), ["postgresWikiStore"])
    .register("entryPresentationJobService", ({ entryPresentationRepository, presentationArtifactStore }) => {
      const service = createEntryPresentationJobService({
        repository: entryPresentationRepository,
        artifactStore: presentationArtifactStore,
        readEntryPresentationBundle: stateAccess.readEntryPdfBundle,
        enqueuePersistedJob: lifecycle.enqueuePersistedJob,
        appendAuditEvent,
        now: deps.now
      });
      runtimeRefs.entryPresentationJobService = service;
      return service;
    }, ["entryPresentationRepository", "presentationArtifactStore"])
    .register("feishuConnector", (services) => createFeishuConnector({
      ingestService: services.ingestService,
      startBackgroundJob: lifecycle.startBackgroundJob,
      appendAuditEvent,
      readState: stateAccess.isPostgresStorageEnabled() ? null : stateAccess.readState,
      connectorStateReader: stateAccess.isPostgresStorageEnabled()
        ? createFeishuConnectorProjectionReader({
          readProjection: stateAccess.readClientState,
          readEntryBundle: stateAccess.readEntryPdfBundle
        })
        : null,
      wikiRepositoryV2: services.wikiRepositoryV2,
      qaService: services.qaService,
      entryWorkflowService: services.entryWorkflowService,
      entryPdfService: services.entryPdfService,
      crawlerService: services.crawlerService,
      documentExtractionService: services.documentExtractionService,
      intentRouterService: services.feishuIntentRouterService,
      meetingPrepPdfService: services.meetingPrepPdfService,
      meetingPrepService: services.meetingPrepService,
      meetingSumRuntime: services.meetingSumRuntime,
      researchRequestParser: services.meetingPrepModelService,
      getFeishuConfig: getRuntimeFeishuConfig,
      getFeishuConnectionsForBroadcast: getRuntimeFeishuConnectionsForBroadcast,
      id: deps.id,
      now: deps.now
    }), ["ingestService", "wikiRepositoryV2", "qaService", "entryWorkflowService", "entryPdfService", "crawlerService", "documentExtractionService", "feishuIntentRouterService", "meetingPrepPdfService", "meetingPrepService", "meetingPrepModelService", "meetingSumRuntime"])
    .register("feishuLongConnectionService", ({ feishuConnector }) => createFeishuLongConnectionService({
      connector: feishuConnector,
      appendAuditEvent,
      getFeishuConnections: getRawFeishuConnections
    }), ["feishuConnector"])
    .register("authService", () => createAuthService({
      readAuthState: stateAccess.readAuthState,
      writeAuthState: stateAccess.writeAuthState,
      mutateAuthState: stateAccess.mutateAuthState,
      appendAuditEvent
    }))
    .register("apiRouter", (services) => createApiRouter({
      mcpMemoryRuntime: createMcpMemoryRuntime({
        publicUrl: getRuntimeEnvValue("MCP_PUBLIC_URL"),
        findRelated: (kind, id, limit) => (kind === "us_company"
          ? services.recommendationRuntime.usCompanySimilarityService
          : services.recommendationRuntime.companySimilarityService).findSimilarCompanies(id, { limit }),
        stores: runtimeRefs.postgresRuntimeStorage?.mcpStores,
        authService: services.authService, readBodyJson, logApi, appendAuditEvent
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
      getEditableRuntimeConfig,
      getDraftPublicationFreshnessConfig: () => ({
        financingRadarPublicationMaxAgeDays: getFinancingRadarDraftPublicationConfig().maxAgeDays
      }),
      getDraftReviewRetentionConfig: () => getDraftReviewRetentionConfig(env),
      updateRuntimeEnvConfig: (payload) => updateRuntimeEnvConfig(paths.envFile, payload),
      checkRuntimeConfigConsistency: () => checkRuntimeConfigConsistency(paths.envFile),
      getRuntimeCrawlerConfig: runtimeConfig.getRuntimeCrawlerConfig,
      modelConnectionService: services.modelConnectionService,
      chromiumSearchAdminClient: services.chromiumSearchAdminClient,
      openDeepResearchClient: services.openDeepResearchClient,
      crawlerService: services.crawlerService,
      usCompanyRadarCrawlerService: services.usCompanyRadarCrawlerService,
      onBeforeUsCompanyRadarHandle: runtimeConfig.refreshRuntimeUsCompanyRadarConfig,
      onUsCompanyRadarConfigSaved: (config) => { runtimeRefs.runtimeUsCompanyRadarConfig = config || {}; },
      qaService: services.qaService,
      documentExtractionService: services.documentExtractionService,
      serveSourceArchiveFile: sourceArchiveService.serveSourceArchiveFile,
      cancelJob: lifecycle.cancelJob,
      signalWithTimeout: lifecycle.signalWithTimeout,
      getJobStatus: lifecycle.getJobStatus,
      cleanupPersistedJobs: lifecycle.cleanupPersistedJobs,
      enqueuePersistedJob: lifecycle.enqueuePersistedJob,
      startBackgroundJob: lifecycle.startBackgroundJob,
      runCancelableJob: lifecycle.runCancelableJob,
      batchIngestQueue: services.batchIngestQueue,
      ingestService: services.ingestService,
      entryWorkflowService: services.entryWorkflowService,
      companyEvidenceService: services.companyEvidenceService,
      modelAnalysisService: services.modelAnalysisService,
      entryPresentationJobService: services.entryPresentationJobService,
      companyProfileV2Config: getCompanyProfileV2Config(),
      researchGraphService: services.researchGraphService,
      contentRelationService: services.contentRelationService,
      companySimilarityService: services.recommendationRuntime.companySimilarityService,
      usCompanySimilarityService: services.recommendationRuntime.usCompanySimilarityService,
      recommendationService: services.recommendationRuntime.recommendationService,
      eventBus: services.eventBus,
      wikiLintService: services.wikiLintService,
      researchWikiLintFinding,
      investmentFieldTaxonomy,
      vectorStore: services.vectorStore,
      embeddingService: services.embeddingRagService,
      legalDocumentStore: services.legalDocumentStore,
      postgresWikiStore: runtimeRefs.postgresWikiStore,
      connectorServices: { feishu: services.feishuConnector, feishuLongConnection: services.feishuLongConnectionService },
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
        )
      }),
      runtimeRefs,
      applicationModuleCatalog: services.applicationModuleCatalog
    }), ["modelConnectionService", "chromiumSearchAdminClient", "openDeepResearchClient", "crawlerService", "usCompanyRadarCrawlerService", "qaService", "documentExtractionService", "batchIngestQueue", "ingestService", "entryWorkflowService", "companyEvidenceService", "modelAnalysisService", "entryPresentationJobService", "researchGraphService", "contentRelationService", "recommendationRuntime", "eventBus", "wikiLintService", "vectorStore", "embeddingRagService", "legalDocumentStore", "feishuConnector", "feishuLongConnectionService", "authService", "applicationModuleCatalog"]);
}

function createFeishuCompanyHintReader({ postgresWikiStore } = {}) {
  return async ({ text } = {}) => {
    if (!postgresWikiStore?.isEnabled?.() || !postgresWikiStore.searchEntriesByText) return [];
    const entries = await postgresWikiStore.searchEntriesByText(String(text || ""), { limit: 30 });
    return buildCompanyHints({ entries: entries || [], drafts: [] }, text);
  };
}

module.exports = {
  registerConnectorApiServices
};
