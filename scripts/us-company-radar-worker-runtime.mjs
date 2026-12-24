import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

const { createStateStore } = require("../storage/state/state-store.js");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");
const {
  createPostgresOverseasRadarRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const { createPersistentJobStore } = require("../storage/jobs/job-store.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");
const {
  loadEnvFile,
  getModelConfig,
  getPipelineRecoveryConfig,
  getUsCompanyRadarCrawlerConfig,
  getCrawlerRuntimeConfig, getRuntimeEnvValue,
  ensureRuntimeEnvDefault
} = require("../shared/runtime-config.js");
const { createUsCompanyRadarSearchPort } = require("../crawler/us-company-radar-search-port.js");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  US_COMPANY_MODULE_CAPABILITIES,
  createUsCompanyModule
} = require("../us-company/module.js");
const {
  createUsCompanyRadarRuntimeServices
} = require("../us-company/radar-runtime-services.js");
const { createModelAnalysisService } = require("../ai/model-analysis-service.js");
const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");
const { createUsCompanyModelAnalysisCapabilities } = require("../us-company/public.js");
const { createUsCompanyRuntimeProfileService } = require("../us-company/profile-runtime-composition.js");
const {
  createFundingParticipantReviewAiService
} = require("../shared-company/funding/funding-participant-review-ai-service.js");
const {
  createUsCompanyFundingParticipantReviewService
} = require("../us-company/funding/funding-participant-review-service.js");
const { createSourceProcessingService } = require("../source-processing/source-processing-service.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const {
  createUsCompanyRelationProjectionQueueService
} = require("../content-relation/us-company-relation-projection-queue-service.js");

export const DEFAULT_POLL_MS = 60 * 1000;
export const DEFAULT_INTERVAL_HOURS = 12;
export const MIN_PARSED_TEXT_LENGTH = 20;
export const US_COMPANY_SEARCH_INTENTS = [
  { key: "overview", query: "{company}" },
  { key: "official", query: "{company} official website company product" },
  { key: "founders", query: "{company} founders CEO leadership team" },
  { key: "funding", query: "{company} funding round investors valuation Series A seed" },
  { key: "news", query: "{company} startup funding news TechCrunch Crunchbase" },
  { key: "product", query: "{company} product customers business model" }
];

export async function createUsCompanyRadarWorkerRuntime({
  rootDir,
  dataDir = path.join(rootDir, "data"),
  stateFile = path.join(dataDir, "state.json"),
  auditFile = path.join(dataDir, "audit-log.jsonl"),
  envFile = path.join(rootDir, ".env")
} = {}) {
  await loadEnvFile(envFile);
  ensureRuntimeEnvDefault("POSTGRES_WIKI_POOL_MAX", getRuntimeEnvValue("US_COMPANY_RADAR_WORKER_POSTGRES_POOL_MAX") || "2");
  ensureRuntimeEnvDefault("POSTGRES_POOL_CONNECTION_TIMEOUT_MS", getRuntimeEnvValue("US_COMPANY_RADAR_WORKER_POSTGRES_CONNECTION_TIMEOUT_MS") || "15000");

  let stateStore = null;
  const {
    contentRelationRepository,
    dataAccess: postgresWikiStore,
    webPageCorpusStore
  } = createPostgresOverseasRadarRuntimeStorage({
    role: "us-radar-worker",
    appendAuditEvent: async (type, detail) => stateStore?.appendAuditEvent(type, detail)
  });
  stateStore = createStateStore({
    dataDir,
    stateFile,
    auditFile,
    id,
    prepareStateWrite: createRadarReadonlyStateWriteGuard({
      isPostgresEnabled: () => Boolean(postgresWikiStore.isEnabled?.())
    }),
    afterAudit: async (event) => postgresWikiStore.recordAuditEvent?.(event)
  });
  await stateStore.ensureDataDir();
  const jobResultStore = createJobResultStore({ dataDir });
  const persistentJobStore = createPersistentJobStore({
    getPostgresWikiStore: () => postgresWikiStore,
    backend: postgresWikiStore.isEnabled?.() ? "postgres" : "state",
    readState: () => stateStore.readState(),
    writeState: (state) => stateStore.writeState(state)
  });
  const jobManager = createJobManager({
    id, appendAuditEvent: stateStore.appendAuditEvent, jobStore: persistentJobStore,
    readState: persistentJobStore.readJobState, writeState: persistentJobStore.writeJobState, jobResultStore
  });
  const {
    throwIfAborted,
    isAbortError,
    signalWithTimeout
  } = jobManager;

  const modelAnalysisService = createModelAnalysisService({
    readRuntimeEnv: getRuntimeEnvValue,
    createCompanyModelAnalysisCapabilities,
    createUsCompanyModelAnalysisCapabilities,
    getModelConfig,
    appendAuditEvent: stateStore.appendAuditEvent,
    buildSystemPrompt: () => "",
    buildModelInput: () => ({ text: "" }),
    analyzeLocally: () => ({}),
    normalizeResult: (value) => value || {},
    normalizeType: (value) => value,
    isAbortError,
    signalWithTimeout
  });
  const fundingParticipantReviewAiService = createFundingParticipantReviewAiService({
    getModelConfig,
    appendAuditEvent: stateStore.appendAuditEvent,
    signalWithTimeout,
    isAbortError
  });
  const fundingParticipantReviewService = createUsCompanyFundingParticipantReviewService({
    reviewCompanyFunding: fundingParticipantReviewAiService.reviewCompanyFunding,
    appendAuditEvent: stateStore.appendAuditEvent
  });
  const sourceProcessingService = createSourceProcessingService({
    repository: postgresWikiStore,
    id,
    now: () => new Date().toISOString()
  });
  const contentRelationQueueService = createUsCompanyRelationProjectionQueueService({
    repository: contentRelationRepository,
    appendAuditEvent: stateStore.appendAuditEvent
  });

  let runtimeUsCompanyRadarConfig = {};

  async function readIngestJob(jobId) {
    const idValue = String(jobId || "").trim();
    if (!idValue) return null;
    if (postgresWikiStore?.isEnabled?.() && typeof postgresWikiStore.findJob === "function") {
      return postgresWikiStore.findJob(idValue);
    }
    const state = await stateStore.readState().catch(() => ({}));
    return (Array.isArray(state.jobs) ? state.jobs : []).find((job) => String(job?.id || "") === idValue) || null;
  }

  const baseSearchPort = createUsCompanyRadarSearchPort({
    crawlerRuntimeConfig: getCrawlerRuntimeConfig,
    rootDir,
    appendAuditEvent: stateStore.appendAuditEvent,
    webPageCorpusStore,
    getConfigValue: getRuntimeEnvValue,
    getCrawlerConfig: getRuntimeUsCompanyRadarCrawlerConfig,
    getModelConfig,
    throwIfAborted,
    isAbortError,
    signalWithTimeout
  });
  const searchPort = Object.freeze({
    ...baseSearchPort,
    getSearchRuntimeRevision: () => buildPipelineInputRevision({
      designVersion: "us-company-enrichment-search-runtime-v1",
      crawler: getRuntimeUsCompanyRadarCrawlerConfig(),
      limits: readCrawlerSearchLimits(),
      minParsedTextLength: MIN_PARSED_TEXT_LENGTH
    })
  });
  const crawlerAdapter = Object.freeze({
    fetchPublicPage: (...args) => baseSearchPort.fetchPublicPage(...args)
  });
  const { discoveryService, enrichmentService } = createUsCompanyRadarRuntimeServices({
    searchPort,
    repository: postgresWikiStore,
    modelAnalysisService,
    sourceProcessingService,
    appendAuditEvent: stateStore.appendAuditEvent
  });
  const capability = US_COMPANY_MODULE_CAPABILITIES;
  const moduleCatalog = await composeApplicationModules({
    capabilities: {
      [capability.AUDIT]: { record: stateStore.appendAuditEvent },
      [capability.CLASSIFIER]: (company, taxonomy, context) => (
        modelAnalysisService.classifyCompanyDirectory(company, taxonomy, context)
      ),
      [capability.CONTENT_RELATION]: contentRelationQueueService,
      [capability.CRAWLER]: crawlerAdapter,
      [capability.RADAR_SEARCH]: searchPort,
      [capability.DISCOVERY]: discoveryService,
      [capability.ENRICHMENT]: enrichmentService,
      [capability.FUNDING_PARTICIPANT_REVIEW]: fundingParticipantReviewService,
      [capability.INGEST_JOB_READER]: readIngestJob,
      [capability.JOB_ENQUEUE]: jobManager.enqueuePersistedJob,
      [capability.PROFILE]: createUsCompanyRuntimeProfileService({ getModelConfig, readRuntimeEnv: getRuntimeEnvValue,
        appendAuditEvent: stateStore.appendAuditEvent }),
      [capability.REPOSITORY]: postgresWikiStore,
      [capability.STATE]: {
        read: stateStore.readState,
        write: stateStore.writeState
      }
    },
    modules: [createUsCompanyModule({ pipelineConfig: getPipelineRecoveryConfig() })]
  });
  const adminService = moduleCatalog.getCapability(capability.ADMIN);

  function setRuntimeUsCompanyRadarConfig(config = {}) {
    runtimeUsCompanyRadarConfig = config || {};
  }

  function getRuntimeUsCompanyRadarCrawlerConfig() {
    const base = getUsCompanyRadarCrawlerConfig();
    const config = runtimeUsCompanyRadarConfig || {};
    return {
      ...base,
      enabled: config.enabled || base.enabled || "1",
      scope: "us_company_radar",
      startupSiteEnabled: "0",
      searchLanguage: config.searchLanguage || base.searchLanguage || "en-US",
      searchCategories: config.searchCategories || base.searchCategories || "general,news",
      directBingBaseUrl: config.directBingBaseUrl || base.directBingBaseUrl || "https://www.bing.com",
      directBingBaseUrls: [
        config.directBingBaseUrl,
        ...(Array.isArray(base.directBingBaseUrls) ? base.directBingBaseUrls : []),
        base.directBingBaseUrl
      ].filter(Boolean)
    };
  }

  return {
    adminService,
    jobManager,
    contentRelationQueueService,
    moduleCatalog,
    stateStore,
    postgresWikiStore,
    setRuntimeUsCompanyRadarConfig,
    getPollMs: () => readPositiveInt(getRuntimeEnvValue("US_COMPANY_RADAR_POLL_MS"), DEFAULT_POLL_MS),
    getStartupDelayMs: () => readNonNegativeInt(getRuntimeEnvValue("US_COMPANY_RADAR_START_DELAY_MS"), 60 * 1000)
  };
}

export function readPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function readNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function readCrawlerSearchLimits() {
  return {
    maxSearchQueries: readPositiveInt(getRuntimeEnvValue("CRAWLER_MAX_SEARCH_QUERIES"), 3),
    maxCandidatePages: readPositiveInt(getRuntimeEnvValue("CRAWLER_MAX_CANDIDATE_PAGES"), 6),
    maxHydratedPages: readPositiveInt(getRuntimeEnvValue("CRAWLER_MAX_HYDRATED_PAGES"), 6),
    targetUsablePages: readPositiveInt(getRuntimeEnvValue("CRAWLER_TARGET_USABLE_PAGES"), 3),
    pageFetchTimeoutMs: readPositiveInt(getRuntimeEnvValue("CRAWLER_PAGE_FETCH_TIMEOUT_MS"), 12000),
    pageHostMaxConcurrency: readPositiveInt(getRuntimeEnvValue("CRAWLER_PAGE_HOST_MAX_CONCURRENCY"), 2),
    pageHostMinStartIntervalMs: readPositiveInt(getRuntimeEnvValue("CRAWLER_PAGE_HOST_MIN_START_INTERVAL_MS"), 250),
    pageHostAcquireTimeoutMs: readPositiveInt(getRuntimeEnvValue("CRAWLER_PAGE_HOST_ACQUIRE_TIMEOUT_MS"), 15000),
    directBingResultLimit: readPositiveInt(getRuntimeEnvValue("US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT"), 4)
  };
}

function id(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}
