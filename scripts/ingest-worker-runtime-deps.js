"use strict";

const { chromium } = require("playwright");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { getInvalidIngestWorkerJobReason } = require("../ingest/ingest-worker-job-guard.js");
const { createMaterialArchive } = require("../ingest/material/material-archive.js");
const { runMaterialVectorIndexJob } = require("../ingest/material/material-vector-index-job.js");
const { createInternalResearchSearchService } = require("../qa/internal-research-search-service.js");
const { createLocalModelRevisionReader } = require("../rag/local-model-revision.js");
const { createRerankerService } = require("../rag/reranker-service.js");
const { createWikiRepositoryV2 } = require("../repositories/wiki-repository-v2.js");
const { nowIso } = require("../shared/date-utils.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const {
  getMaterialArchiveLimits,
  getModelConfig,
  getRuntimeEnvValue
} = require("../shared/runtime-config.js");
const { createPostgresVectorStore } = require("../storage/postgres/postgres-vector-store.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { createIngestWorkerBatchQueue } = require("./ingest-worker-batch-queue-runtime.js");
const { createIngestWorkerCoreRuntime } = require("./ingest-worker-core-runtime.js");
const { createIngestWorkerCrawlerRuntime } = require("./ingest-worker-crawler-runtime.js");
const {
  createWorkerServices,
  MIN_PARSED_TEXT_LENGTH
} = require("./ingest-worker-service-composition.js");
const {
  createClientStateReader,
  createLintConfigAccess
} = require("./ingest-worker-runtime-access.js");
const { defaultId, isUsCompanyRadarPayload } = require("./ingest-worker-runtime-utils.js");

const COMPANY_SUMMARY_SECTION_MAX_LENGTH = 300;

async function createIngestWorkerRuntimeDeps({
  rootDir,
  dataDir,
  stateFile,
  auditFile,
  materialsDir,
  readPositiveIntEnv,
  id = defaultId,
  now = nowIso,
  coreRuntime = null
}) {
  const core = coreRuntime || await createIngestWorkerCoreRuntime({ dataDir, stateFile, auditFile, id, now });
  const { appendAuditEvent, lifecycle, postgresWikiStore, stateStore } = core;
  const materialArchive = createMaterialArchive({ rootDir: materialsDir, limits: getMaterialArchiveLimits() });
  const wikiTextNormalizer = createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: COMPANY_SUMMARY_SECTION_MAX_LENGTH,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
  const structuredJsonModelService = createStructuredJsonModelService({
    readRuntimeEnv: getRuntimeEnvValue,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout: lifecycle.signalWithTimeout
  });
  const rerankerService = createRerankerService({
    readRuntimeEnv: getRuntimeEnvValue,
    appendAuditEvent,
    readLocalModelRevision: createLocalModelRevisionReader()
  });
  const crawlerRuntime = createIngestWorkerCrawlerRuntime({
    rootDir,
    appendAuditEvent,
    lifecycle,
    readPositiveIntEnv,
    postgresWikiStore,
    playwrightBrowserType: chromium,
    rerankerService,
    structuredJsonModelService,
    minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
    webPageCorpusStore: core.webPageCorpusStore
  });
  const vectorStore = createPostgresVectorStore({ appendAuditEvent });
  const wikiRepositoryV2 = createWikiRepositoryV2({ postgresWikiStore });
  const readState = (...args) => stateStore.readState(...args);
  const writeState = async (state) => stateStore.writeState(await stateStore.externalizeState(state));
  const readClientState = createClientStateReader({ postgresWikiStore, readState });
  const lintState = createLintConfigAccess({ postgresWikiStore, stateStore, readState, writeState });
  const services = await createWorkerServices({
    appendAuditEvent,
    crawlerRuntime,
    id,
    lintState,
    materialArchive,
    now,
    postgresWikiStore,
    readClientState,
    readPositiveIntEnv,
    readState,
    rerankerService,
    stateStore,
    structuredJsonModelService,
    vectorStore,
    wikiRepositoryV2,
    wikiTextNormalizer,
    writeState,
    contentRelationRepository: core.contentRelationRepository,
    enqueuePersistedJob: lifecycle.enqueue,
    lifecycle
  });
  return buildRuntimeDependencies({
    core,
    services,
    crawlerRuntime,
    vectorStore,
    wikiRepositoryV2,
    readState,
    id,
    now
  });
}

function buildRuntimeDependencies({ core, services, crawlerRuntime, vectorStore, wikiRepositoryV2, readState, id, now }) {
  const { appendAuditEvent, lifecycle, persistentJobStore, postgresWikiStore } = core;
  return {
    ...services,
    batchIngestQueue: createIngestWorkerBatchQueue({ coreRuntime: core, services, vectorStore, wikiRepositoryV2, getRuntimeEnvValue }),
    closeCrawlerResources: async () => {
      try {
        await services.applicationModuleCatalog.dispose();
      } finally {
        await crawlerRuntime.close();
      }
    },
    appendAuditEvent,
    cleanPublicPageText,
    id,
    internalResearchSearchService: createInternalResearchSearchService({ readRuntimeEnv: getRuntimeEnvValue, crawlerService: crawlerRuntime.crawlerService }),
    isAbortError: lifecycle.isAbortError,
    getInvalidIngestWorkerJobReason,
    isUsCompanyRadarPayload: crawlerRuntime.isUsCompanyRadarPayload,
    lifecycle,
    materialVectorIndexer: services.materialVectorIndexer,
    now,
    persistentJobStore,
    postgresWikiStore,
    readState,
    refreshRuntimeUsCompanyRadarConfig: () => crawlerRuntime.refreshRuntimeUsCompanyRadarConfig(postgresWikiStore, readState),
    runMaterialVectorIndexJob,
    signalWithTimeout: lifecycle.signalWithTimeout,
    vectorStore
  };
}

module.exports = {
  createIngestWorkerRuntimeDeps,
  isUsCompanyRadarPayload,
  MIN_PARSED_TEXT_LENGTH
};
