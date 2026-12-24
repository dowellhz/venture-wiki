"use strict";

const { createPersonRoutes } = require("../person/routes/person-routes.js");
const { createEntryVersionRoutes } = require("./entry-version-routes.js");
const { createEntryMutationAuthorizationService } = require("../entry/entry-mutation-authorization-service.js");
const { createAuthRoutes } = require("./auth-routes.js");
const { createSystemStatusRoutes } = require("./system-status-routes.js");
const { createWeeklyFinancingRoutes } = require("./weekly-financing-routes.js");
const { createUsCompanyApiRouteGroup } = require("../us-company/api-route-adapter.js");
const { createLegalDocumentRoutes } = require("../legal-document/routes.js");
const { createLegalModelAnswerer } = require("../legal-document/legal-model-answerer.js");
const { createGovernanceRouteGroup } = require("./api-governance-route-group.js");
const { createApiRelationRouteGroup } = require("./api-relation-route-group.js");
const { createEntryReadRoutes } = require("./entry-read-routes.js");
const { createEntryWriteRoutes } = require("./entry-write-routes.js");
const { createConnectorRoutes } = require("./connector-routes.js");
const { createJobRoutes } = require("./job-routes.js");
const { createOperationRoutes } = require("./operation-routes.js");
const { createBatchIngestRoutes } = require("./batch-ingest-routes.js");
const { createIngestRoutes } = require("./ingest-routes.js");
const { createStateRoutes } = require("./state-routes.js");
const { createWikiDirectoryRoutes } = require("./wiki-directory-routes.js");
const { createQueryRoutes } = require("./query-routes.js");
const { createFileRoutes } = require("./file-routes.js");
const { createIndustryPaperRoutes } = require("./industry-paper-routes.js");
const { createIndustryProspectusRouteGroup } = require("./industry-prospectus-routes.js");
const { createMeetingSumRoutes } = require("./meeting-sum-routes.js");
const { createPersonDuplicateReviewRoutes } = require("./person-duplicate-review-routes.js");
const { createReviewInboxRouteGroup } = require("./review-inbox-route-group.js");
const { createApiSearchRoutes } = require("./api-search-route-factory.js");
const { createBasicApiRoutes, buildHealthPayload } = require("./basic-api-routes.js");
const { createMcpRoutes } = require("./mcp-routes.js");
const { createMcpWikiToolService } = require("../mcp/mcp-wiki-tool-service.js");
const { createPaperStoreAdapter } = require("../industry-paper/paper-runtime.js");
const { createProspectusStoreAdapter } = require("../industry-prospectus/prospectus-runtime.js");
const { createMaintenanceEvidenceRoutes } = require("./maintenance-evidence-routes.js");
const { createApiRouteRuntime } = require("./api-route-runtime-factory.js");
const { createWikiLintHttpServiceAdapter } = require("../quality/wiki-lint-http-service-adapter.js");

function createApiRouteRegistry(deps, helpers) {
  const runtime = createApiRouteRuntime(deps, helpers);

  return {
    personDuplicateReviewStateService: runtime.personDuplicateReviewStateService,
    routes: createApiRouteGroups({
      ...deps, ...helpers, ...runtime
    })
  };
}

function createApiRouteGroups(context) {
  const {
    json, logApi, readBodyJson, stateFile, deploymentInfo, readClientStateCore,
    readAuditEvents, appendAuditEvent, resetAll, materialArchive, getModelConfig,
    crawlerService, usCompanyRadarCrawlerService,
    qaService, documentExtractionService, serveSourceArchiveFile, cancelJob, getJobStatus,
    cleanupPersistedJobs, enqueuePersistedJob, startBackgroundJob, runCancelableJob,
    batchIngestQueue, ingestService, entryWorkflowService, companyEvidenceService,
    researchGraphService, contentRelationService, wikiLintService, vectorStore,
    embeddingService, legalDocumentStore, postgresWikiStore, configuredPostgresWikiStore,
    connectorServices, authService, permissionService,
    internalApiToken, internalResearchSearchProxyUrl, serviceHealth, isAdminUser,
    readClientStateForResponse, readWikiDirectoryState,
    hydratePersonJobStatusNames, buildCoreClientStateViewModel,
    wikiDirectoryQueryService, entryVersionApiService,
    recordEntryVersionFromState, personEnrichmentService, personDuplicateReviewStateService,
    wikiSearchService, rerankerService, radarIngestAdmissionService, paperWorkflowService, meetingSumRuntime,
    buildCoreDirectoryPages, readBootstrapState, readInitialBootstrapState,
    entryPdfBundleReader, entryPresentationJobService, entryDirectoryService, rootDir,
    applicationModuleCatalog, weeklyFinancingService,
    operationRunService, operationRunCommandService, maintenanceEvidenceService,
    legalDocumentService
  } = context;
  const entryReadRoutes = createEntryReadRoutes({
    json,
    logApi,
    readEntryPdfBundle: entryPdfBundleReader.readEntryPdfBundle,
    entryPresentationJobService,
    postgresWikiStore,
    companyEvidenceService,
    serveSourceArchiveFile,
    permissionService
  });
  const executeWorkflowCommand = typeof applicationModuleCatalog?.executeContract === "function"
    ? (name, message) => applicationModuleCatalog.executeContract({
        kind: "command", name, version: 1, message
      })
    : null;
  const enqueueWorkflowJob = executeWorkflowCommand
    ? (jobId, job = {}) => executeWorkflowCommand("workflow.job.enqueue", {
        jobId,
        type: job.type,
        payload: job.payload
      })
    : enqueuePersistedJob;
  const governanceRoutes = createGovernanceRouteGroup({
    ...context,
    wikiLintService: createWikiLintHttpServiceAdapter({
      service: wikiLintService,
      store: postgresWikiStore,
      readLocalState: context.readFullStateFallback
    }),
    enqueuePersistedJob: enqueueWorkflowJob
  });
  const entryMutationAuthorization = createEntryMutationAuthorizationService({
    permissionService,
    readEntry: (entryId) => configuredPostgresWikiStore?.readEntryById?.(entryId) || null
  });
  return {
      ...governanceRoutes,
      authRoutes: createAuthRoutes({
        authService,
        json,
        logApi,
        readBodyJson,
        isAdminUser,
        readBootstrapState,
        readInitialBootstrapState,
        getBootstrapServerInfo: () => buildHealthPayload({ stateFile, connectorServices, serviceHealth, deploymentInfo })
      }),
      basicApiRoutes: createBasicApiRoutes({
        json,
        logApi,
        readBodyJson,
        stateFile,
        deploymentInfo,
        connectorServices,
        serviceHealth,
        storageReadiness: configuredPostgresWikiStore?.checkReadiness,
        readAuditEvents,
        postgresWikiStore
      }),
      batchIngestRoutes: createBatchIngestRoutes({ json, logApi, readBodyJson, batchIngestQueue }),
      connectorRoutes: createConnectorRoutes({ json, logApi, readBodyJson, connectorServices, appendAuditEvent }),
      entryReadRoutes,
      entryVersionRoutes: createEntryVersionRoutes({ json, logApi, readBodyJson, isAdminUser, entryMutationAuthorization, entryVersionApiService }),
      entryWriteRoutes: createEntryWriteRoutes({
        json,
        logApi,
        readBodyJson,
        entryMutationAuthorization,
        entryWorkflowService,
        wikiLintService,
        vectorStore,
        recordEntryVersionFromState,
        readClientStateForResponse,
        startBackgroundJob,
        runCancelableJob
      }),
      fileRoutes: createFileRoutes({ json, logApi, readBodyJson, documentExtractionService }),
      ingestRoutes: createIngestRoutes({
        json,
        logApi,
        readBodyJson,
        ingestService,
        recordEntryVersionFromState,
        checkRadarQueueAdmission: (...args) => radarIngestAdmissionService.checkAdmission(...args),
        enqueuePersistedJob: enqueueWorkflowJob,
        startBackgroundJob,
        runCancelableJob
      }),
      industryPaperRoutes: createIndustryPaperRoutes({
        json,
        logApi,
        readBodyJson,
        paperWorkflowService,
        enqueuePersistedJob: enqueueWorkflowJob,
        startBackgroundJob,
        runCancelableJob
      }),
      industryProspectusRoutes: createIndustryProspectusRouteGroup({
        ...context,
        enqueuePersistedJob: enqueueWorkflowJob
      }),
      meetingSumRoutes: createMeetingSumRoutes({
        json,
        logApi,
        readBodyJson,
        meetingSumRuntime,
        startBackgroundJob,
        runCancelableJob
      }),
      ...createApiSearchRoutes({
        json,
        logApi,
        readBodyJson,
        crawlerService,
        usCrawlerService: usCompanyRadarCrawlerService || crawlerService,
        wikiSearchService,
        internalApiToken,
        internalResearchSearchProxyUrl
      }),
      jobRoutes: createJobRoutes({
        json,
        logApi,
        readBodyJson,
        readPersonStatusEntries: postgresWikiStore?.readPersonStatusEntries,
        cancelJob,
        getJobStatus,
        cleanupPersistedJobs,
        hydrateJobStatusNames: hydratePersonJobStatusNames
      }),
      legalDocumentRoutes: createLegalDocumentRoutes({
        json,
        logApi,
        readBodyJson,
        legalDocumentService,
        documentExtractionService,
        legalDocumentStore,
        legalModelAnswerer: createLegalModelAnswerer({
          getModelConfig,
          appendAuditEvent
        }),
        embeddingService,
        rerankerService,
        crawlerService,
        rootDir
      }),
      mcpRoutes: createMcpRouteGroup({ context, wikiSearchService, entryReadRoutes }),
      operationRoutes: createOperationRoutes({
        json,
        logApi,
        operationRunService,
        operationRunCommandService,
        permissionService,
        isAdminUser
      }),
      maintenanceEvidenceRoutes: createMaintenanceEvidenceRoutes({
        json,
        logApi,
        service: maintenanceEvidenceService
      }),
      personDuplicateReviewRoutes: createPersonDuplicateReviewRoutes({
        json,
        logApi,
        readBodyJson,
        resolvePersonDuplicateReview: (...args) => personDuplicateReviewStateService.resolveReview(...args)
      }),
      ...createReviewInboxRouteGroup({ ...context, personDuplicateReviewStateService }),
      personRoutes: createPersonRoutes({ json, logApi, readBodyJson, personEnrichmentService }),
      queryRoutes: createQueryRoutes({
        json,
        logApi,
        readBodyJson,
        qaService,
        searchWikiEntries: (...args) => wikiSearchService.searchWikiEntries(...args)
      }),
      ...createApiRelationRouteGroup({
        json,
        logApi,
        readBodyJson,
        contentRelationService,
        postgresWikiStore,
        companySimilarityService: context.companySimilarityService,
        usCompanySimilarityService: context.usCompanySimilarityService,
        recommendationService: context.recommendationService,
        researchGraphService,
        isAdminUser
      }),
      stateRoutes: createStateRoutes({
        json,
        logApi,
        readBodyJson,
        readClientStateCore,
        readClientStateForResponse,
        attachReviewState: (state) => personDuplicateReviewStateService.attachReviewState(state),
        buildCoreClientStateViewModel,
        buildCoreDirectoryPages,
        readWikiDirectorySummary: postgresWikiStore?.readWikiDirectorySummary,
        appendAuditEvent,
        resetAll,
        materialArchive
      }),
      systemStatusRoutes: createSystemStatusRoutes({ json, logApi }),
      usCompanyRoutes: createUsCompanyApiRouteGroup(context),
      weeklyFinancingRoutes: createWeeklyFinancingRoutes({
        json, logApi, readBodyJson, weeklyFinancingService
      }),
      wikiDirectoryRoutes: createWikiDirectoryRoutes({
        json, logApi,
        entryDirectoryService,
        wikiDirectoryQueryService,
        contentRelationService,
        readWikiDirectoryState,
        readWikiDirectorySummary: postgresWikiStore?.readWikiDirectorySummary,
        readWikiDirectoryPage: postgresWikiStore?.readWikiDirectoryPage
      })
  };
}

function createMcpRouteGroup({ context, wikiSearchService, entryReadRoutes }) {
  const { readBodyJson, logApi, postgresWikiStore } = context;
  const toolService = createMcpWikiToolService({
    searchWikiEntries: (...args) => wikiSearchService.searchWikiEntries(...args),
    readEntryDetail: (...args) => entryReadRoutes.readEntryDetailPayload(...args),
    readUsCompanyById: postgresWikiStore?.readUsCompanyById,
    readUsCompanySources: postgresWikiStore?.readUsCompanySources
  });
  return createMcpRoutes({ readBodyJson, logApi, toolService });
}

module.exports = {
  createApiRouteRegistry,
  createPaperStoreAdapter,
  createProspectusStoreAdapter
};
