"use strict";

const path = require("node:path");
const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { createEntryVersionApiServiceWithDirectoryUpdates } = require("./entry-version-api-service-factory.js");
const { createPersonEnrichmentService } = require("../person/services/person-source-enrichment-service.js");
const { syncPersonLinksToCompanies } = require("../person/services/company-people-link-service.js");
const {
  createPersonSourceEnrichmentRepositoryAdapter
} = require("../person/services/person-source-enrichment-repository-adapter.js");
const { createPersonDuplicateMergeService } = require("../person/services/person-duplicate-merge-service.js");
const { createPersonDuplicateReviewStateService } = require("../person/services/person-duplicate-review-state-service.js");
const { createLocalModelRevisionReader } = require("../rag/local-model-revision.js");
const { createRerankerService } = require("../rag/reranker-service.js");
const { createRadarIngestAdmissionService } = require("../radar-company/radar-ingest-admission-service.js");
const { createWikiDirectoryQueryService } = require("../entry/wiki-directory-query-service.js");
const { createWikiSearchService } = require("../entry/wiki-search-service.js");
const { createEntryPdfBundleReader } = require("../report/entry-pdf-bundle-reader.js");
const { createLocalUsCompanyDirectoryStateReader } = require("../storage/local/us-company-directory-state-reader.js");
const { createEntryDraftStorePort } = require("../entry/entry-draft-store-port.js");
const { createEntryPublishPort } = require("../entry/entry-publish-port.js");
const { createIndustryDocumentWorkflowRuntime } = require("../industry-document/workflow-runtime-service.js");
const {
  createIndustryDocumentContractAdapter
} = require("../server/server-industry-document-contract-adapter.js");
const {
  createMeetingSumContractAdapter
} = require("../server/server-meeting-sum-contract-adapter.js");
const { createMeetingSumRuntime } = require("./meeting-sum-runtime-factory.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createModelTextGenerationService } = require("../ai/model-text-generation-service.js");
const { COMPANY_DIRECTORY_PAGE_SIZE } = require("../shared/directory-pagination.js");
const { createFullStateFallbackReader } = require("../shared/state-fallback-audit-service.js");

function createApiRouteRuntime(deps = {}, helpers = {}) {
  const {
    readState, readClientState, readClientStateCore, readEntryPdfBundle, writeState,
    appendAuditEvent, openDeepResearchClient = null, crawlerService = null,
    documentExtractionService, enqueuePersistedJob, entryWorkflowService,
    entryVersionApiService: injectedEntryVersionApiService = null,
    modelAnalysisService, eventBus = null, investmentFieldTaxonomy = [], vectorStore,
    embeddingService, postgresWikiStore: configuredPostgresWikiStore,
    personDuplicateReviewService: injectedPersonDuplicateReviewService = null,
    wikiSearchService: injectedWikiSearchService = null,
    getModelConfig, signalWithTimeout, applicationModuleCatalog = null, runtimeRefs = null
  } = deps;
  const postgresWikiStore = configuredPostgresWikiStore?.isEnabled?.() === false
    ? null
    : configuredPostgresWikiStore;
  const {
    readFullStateFallback: injectedReadFullStateFallback,
    readClientStateForResponse,
    buildCoreClientStateViewModel
  } = helpers;
  const readFullStateFallback = injectedReadFullStateFallback
    || (!postgresWikiStore ? createFullStateFallbackReader({
      readState,
      appendAuditEvent,
      actor: "api-router"
    }) : null);
  const usCompanyDirectoryStateReader = postgresWikiStore
    ? null
    : createLocalUsCompanyDirectoryStateReader({ readState, appendAuditEvent });
  const wikiDirectoryQueryService = createWikiDirectoryQueryService({ investmentFieldTaxonomy });
  const entryVersionApiService = injectedEntryVersionApiService || createEntryVersionApiServiceWithDirectoryUpdates({
    appendAuditEvent, postgresWikiStore, readClientState, eventBus, modelAnalysisService, investmentFieldTaxonomy,
    resolveEntityBeforeCreate: applicationModuleCatalog
      ? (message) => applicationModuleCatalog.executeContract({
          kind: "command",
          name: "identity.resolve-before-create",
          version: 1,
          message
        })
      : null
  });
  const recordEntryVersionFromState = (...args) => entryVersionApiService.recordEntryVersionFromState(...args);
  const personSourceEnrichmentStateAdapter = createPersonEnrichmentStateAdapter({
    postgresWikiStore,
    readClientState,
    now: deps.now
  });
  const personEnrichmentService = createPersonEnrichmentService({
    readState: personSourceEnrichmentStateAdapter ? null : readState,
    writeState: personSourceEnrichmentStateAdapter ? null : writeState,
    readClientState,
    appendAuditEvent,
    recordEntryVersionFromState,
    personSourceEnrichmentStateAdapter,
    enqueuePersistedJob
  });
  const personDuplicateMergeService = !injectedPersonDuplicateReviewService && postgresWikiStore
    ? createPersonDuplicateMergeService({ postgresWikiStore, appendAuditEvent })
    : null;
  const personDuplicateReviewStateService = injectedPersonDuplicateReviewService
    || createPersonDuplicateReviewStateService({
      postgresWikiStore, personDuplicateMergeService, appendAuditEvent, readClientStateForResponse
    });
  const wikiSearchService = injectedWikiSearchService || createWikiSearchService({
    appendAuditEvent, postgresWikiStore, vectorStore, embeddingService
  });
  const rerankerService = createRerankerService({ readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent, readLocalModelRevision: createLocalModelRevisionReader() });
  const radarIngestAdmissionService = createRadarIngestAdmissionService({
    readRuntimeEnv: getRuntimeEnvValue,
    postgresWikiStore, readFullStateFallback, appendAuditEvent
  });
  const industryDocumentRuntime = createIndustryDocumentWorkflowRuntime({
    readRuntimeEnv: getRuntimeEnvValue,
    repository: postgresWikiStore,
    documentExtractionService,
    deepResearchClient: openDeepResearchClient,
    draftStore: createEntryDraftStorePort(postgresWikiStore),
    publishPort: createEntryPublishPort({
      approveDraft: entryWorkflowService?.approveDraft ? (...args) => entryWorkflowService.approveDraft(...args) : null
    }),
    crawlerService,
    wikiSearchService,
    audit: appendAuditEvent,
    getModelConfig,
    signalWithTimeout
  });
  if (runtimeRefs) runtimeRefs.industryDocumentRuntime = industryDocumentRuntime;
  const industryDocumentApi = applicationModuleCatalog
    ? createIndustryDocumentContractAdapter({ applicationModuleCatalog })
    : industryDocumentRuntime;
  const meetingSumRuntime = deps.meetingSumRuntime || createMeetingSumRuntime({
    postgresWikiStore, documentExtractionService, crawlerService, openDeepResearchClient,
    appendAuditEvent, getModelConfig, signalWithTimeout
  });
  if (runtimeRefs) runtimeRefs.meetingSumRuntime = meetingSumRuntime;
  const meetingSumApi = applicationModuleCatalog
    ? createMeetingSumContractAdapter({ applicationModuleCatalog })
    : meetingSumRuntime;
  const buildCoreDirectoryPages = async (state) => ({
    companyRoot: postgresWikiStore?.readWikiDirectoryCompanyRootPage
      ? await postgresWikiStore.readWikiDirectoryCompanyRootPage({ pageSize: COMPANY_DIRECTORY_PAGE_SIZE })
      : wikiDirectoryQueryService.queryEntries(state, {
        type: "公司", page: 1, pageSize: COMPANY_DIRECTORY_PAGE_SIZE
      })
  });
  const readBootstrapState = async () => {
    const state = await readClientStateCore();
    const clientState = buildCoreClientStateViewModel(state);
    return personDuplicateReviewStateService.attachReviewState({
      ...clientState,
      directoryPages: await buildCoreDirectoryPages(state)
    });
  };
  const readInitialBootstrapState = async ({ scope } = {}) => {
    if (!postgresWikiStore?.readWikiDirectorySummary || !postgresWikiStore?.readWikiDirectoryCompanyRootPage) {
      return readBootstrapState();
    }
    // The reader requests the rest of the workspace separately, after its first paint.
    if (scope === "directory" || scope === "reader") {
      return {
        ...buildCoreClientStateViewModel({}),
        directoryPages: scope === "directory" ? await buildCoreDirectoryPages() : {},
        __workspacePending: true
      };
    }
    const [state, summary, companyRoot] = await Promise.all([
      readClientStateCore(),
      postgresWikiStore.readWikiDirectorySummary(),
      postgresWikiStore.readWikiDirectoryCompanyRootPage({ pageSize: COMPANY_DIRECTORY_PAGE_SIZE })
    ]);
    const core = buildCoreClientStateViewModel(state);
    const byType = summary?.counts || {};
    return personDuplicateReviewStateService.attachReviewState({
      ...core,
      entries: [],
      counts: { ...(core?.counts || {}), entries: sumCounts(byType), byType },
      companyTaxonomy: Array.isArray(summary?.companyTaxonomy) ? summary.companyTaxonomy : [],
      directoryPages: { companyRoot },
      __core: true
    });
  };
  const entryPdfBundleReader = readEntryPdfBundle
    ? { readEntryPdfBundle }
    : createEntryPdfBundleReader({ postgresWikiStore });
  return {
    postgresWikiStore,
    configuredPostgresWikiStore,
    readFullStateFallback,
    usCompanyDirectoryStateReader,
    wikiDirectoryQueryService,
    entryVersionApiService,
    recordEntryVersionFromState,
    personEnrichmentService,
    personDuplicateReviewStateService,
    wikiSearchService,
    rerankerService,
    radarIngestAdmissionService,
    paperWorkflowService: industryDocumentApi.paperWorkflowService,
    prospectusWorkflowService: industryDocumentApi.prospectusWorkflowService,
    meetingSumRuntime: meetingSumApi,
    weeklyStructuredJsonModelService: createStructuredJsonModelService({
      readRuntimeEnv: getRuntimeEnvValue,
      getModelConfig, appendAuditEvent, signalWithTimeout
    }),
    weeklyModelTextGenerationService: createModelTextGenerationService({
      getModelConfig, appendAuditEvent, signalWithTimeout, fetchImpl: globalThis.fetch.bind(globalThis)
    }),
    buildCoreDirectoryPages,
    readBootstrapState,
    readInitialBootstrapState,
    entryPdfBundleReader,
    rootDir: path.resolve(__dirname, "..")
  };
}

function sumCounts(counts = {}) {
  return Object.values(counts || {}).reduce((sum, count) => sum + (Number.parseInt(count, 10) || 0), 0);
}

function createPersonEnrichmentStateAdapter({ postgresWikiStore, readClientState, now } = {}) {
  if (!postgresWikiStore) return null;
  if (!postgresWikiStore.readPersonEnrichmentState
    || !postgresWikiStore.readPersonEnrichmentCompanies
    || !postgresWikiStore.commitPersonEnrichmentEntries
    || !postgresWikiStore.readEntryById) {
    return createUnavailablePersonEnrichmentStateAdapter();
  }
  return createPersonSourceEnrichmentRepositoryAdapter({
    repository: postgresWikiStore,
    readClientState,
    syncPersonLinks: syncPersonLinksToCompanies,
    now
  });
}

function createUnavailablePersonEnrichmentStateAdapter() {
  const reject = async () => {
    throw Object.assign(new Error("Postgres person enrichment repository capabilities are incomplete"), {
      code: "PERSON_ENRICHMENT_REPOSITORY_UNAVAILABLE"
    });
  };
  return {
    readPersonMutation: reject,
    writePersonMutation: reject,
    readPersonState: reject,
    readResponseState: reject
  };
}

module.exports = { createApiRouteRuntime, createPersonEnrichmentStateAdapter };
