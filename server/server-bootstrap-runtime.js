const { createWikiLintRemediationRoutingService } = require("../quality/wiki-lint-remediation-routing-service.js");
const { createServiceContainer } = require("../shared/service-container.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { createLogger } = require("../shared/logger.js");
const {
  ensureRuntimeEnvDefault,
  getDraftReviewRetentionConfig,
  getMaterialArchiveLimits,
  getRuntimeEnvValue,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { createStaleDraftArchivalService } = require("../entry/stale-draft-archival-service.js");
const { isPostgresFileSnapshotEnabled } = require("../storage/postgres/postgres-state-snapshot.js");
const { text, corsHeaders } = require("../shared/http-utils.js");
const { FEATURE_FLAGS } = require("../shared/feature-flags.js");
const { createServerPaths, mimeTypes } = require("./server-paths.js");
const { id, now } = require("./server-utils.js");
const { createServerTextNormalizer } = require("./server-text-normalizer.js");
const { configureApiPoolDefaults, createServerRuntimeConfig } = require("./server-runtime-config.js");
const { registerCoreContainerServices } = require("./server-core-container.js");
const { registerCrawlerAndStorageServices } = require("./server-crawler-storage-services.js");
const { createServerStateAccess } = require("./server-state-readers.js");
const { registerApplicationServices } = require("./server-application-services.js");
const {
  createServerApplicationModuleCatalog
} = require("./server-application-module-composition.js");
const {
  registerServerContractBoundaryServices
} = require("./server-contract-boundary-composition.js");
const { createSourceArchiveService } = require("./server-source-archive.js");
const {
  createPostgresLintResearchStateReader,
  createWikiLintResearchAction,
  isUsableSourcePage,
  normalizeCitations
} = require("./wiki-lint-research-action.js");
const { createServerJobRunnerFactory } = require("./server-job-runners.js");
const { registerDomainEventSubscribers } = require("./server-domain-events.js");
const {
  createStopApplication,
  resolveServerResumableJobTypes,
  startServerRuntime
} = require("./server-lifecycle.js");

async function createServerBootstrapRuntime({
  rootDir,
  env = process.env,
  applicationModules,
  applicationModuleCapabilities = {}
} = {}) {
  const paths = createServerPaths(rootDir, env);
  await loadEnvFile(paths.envFile);
  configureApiPoolDefaults({ env, ensureDefault: ensureRuntimeEnvDefault });

  const serverLogger = createLogger({ name: "server" });
  const jobLogger = createLogger({ name: "jobs" });
  const apiLogger = createLogger({ name: "api" });
  const runtimeRefs = {
    postgresWikiStore: null,
    readState: null,
    writeState: null,
    crawlerService: null,
    englishCompanyCrawlerService: null,
    usCompanyRadarCrawlerService: null,
    ingestService: null,
    entryWorkflowService: null,
    wikiLintService: null,
    runtimeUsCompanyRadarConfig: {},
    isPostgresStorageEnabled: () => false
  };
  let audit = { record: async () => null };
  const auditProxy = { record: (...args) => audit.record(...args) };
  const container = createServiceContainer();
  const jobBackend = String(env.DATABASE_URL || getRuntimeEnvValue("DATABASE_URL") || "").trim()
    ? "postgres"
    : "state";

  registerCoreContainerServices(container, {
    paths,
    runtimeRefs,
    audit: auditProxy,
    id,
    jobBackend,
    materialArchiveLimits: getMaterialArchiveLimits(env)
  });
  const stateStore = container.get("stateStore");
  const appendAuditEvent = stateStore.appendAuditEvent;
  audit = createAuditRecorder(appendAuditEvent);
  const lifecycle = createLifecycle(container.get("jobManager"));
  const textRuntime = createServerTextNormalizer();
  const runtimeConfig = createServerRuntimeConfig({
    rootDir: paths.rootDir,
    env,
    runtimeRefs,
    getReadState: () => runtimeRefs.readState || stateStore.readState,
    isPostgresStorageEnabled: () => runtimeRefs.isPostgresStorageEnabled(),
    getPostgresWikiStore: () => runtimeRefs.postgresWikiStore
  });

  registerCrawlerAndStorageServices(container, {
    paths,
    env,
    runtimeRefs,
    runtimeConfig,
    textRuntime,
    appendAuditEvent,
    entryContentStore: container.get("entryContentStore"),
    stateStore,
    id,
    now,
    lifecycle,
    logger: serverLogger
  });

  const postgresWikiStore = runtimeRefs.postgresWikiStore;
  const staleDraftArchivalService = (
    typeof postgresWikiStore?.readDraftArchivalCandidates === "function"
    && typeof postgresWikiStore?.archiveDraftRecord === "function"
  ) ? createStaleDraftArchivalService({
      readDraftArchivalCandidates: postgresWikiStore.readDraftArchivalCandidates,
      archiveDraftRecord: postgresWikiStore.archiveDraftRecord,
      appendAuditEvent,
      now
    }) : null;
  const featureFlags = container.get("featureFlags");
  const stateAccess = createServerStateAccess({
    stateStore,
    sourceContentStore: container.get("sourceContentStore"),
    postgresBackedStateAccess: container.get("postgresBackedStateAccess"),
    postgresWikiStore,
    featureFlags,
    runtimeRefs,
    featureFlagKey: FEATURE_FLAGS.POSTGRES_STORAGE
  });
  runtimeRefs.isPostgresStorageEnabled = stateAccess.isPostgresStorageEnabled;

  registerApplicationServices(container, {
    runtimeRefs,
    stateAccess,
    runtimeConfig,
    textRuntime,
    appendAuditEvent,
    materialArchive: container.get("materialArchive"),
    id,
    now,
    lifecycle,
    normalizeCitations,
    isUsableSourcePage
  });
  const applicationModuleCatalog = await createServerApplicationModuleCatalog({
    container,
    stateAccess,
    runtimeRefs,
    lifecycle,
    appendAuditEvent,
    rootDir: paths.rootDir,
    modules: applicationModules,
    capabilities: applicationModuleCapabilities,
  });
  container.registerValue("applicationModuleCatalog", applicationModuleCatalog);

  const ingestService = container.get("ingestService");
  const sourceArchiveService = createSourceArchiveService({
    readSourceById: stateAccess.readSourceById,
    text,
    corsHeaders,
    mimeTypes
  });
  const { researchWikiLintFinding } = createWikiLintResearchAction({
    remediationRouter: createWikiLintRemediationRoutingService({ store: postgresWikiStore }),
    commitFindingResearch: stateAccess.isPostgresStorageEnabled()
      ? (command) => {
          if (typeof postgresWikiStore.commitLintFindingResearch !== "function") {
            throw Object.assign(new Error("Postgres lint research commit capability unavailable"), {
              code: "LINT_RESEARCH_COMMIT_UNAVAILABLE"
            });
          }
          return postgresWikiStore.commitLintFindingResearch(command);
        }
      : null,
    readResearchState: stateAccess.isPostgresStorageEnabled()
      ? createPostgresLintResearchStateReader({ store: postgresWikiStore })
      : stateAccess.readState,
    writeState: stateAccess.isPostgresStorageEnabled() ? null : stateAccess.writeState,
    allowLocalStateFallback: !stateAccess.isPostgresStorageEnabled(),
    audit,
    ingestService
  });

  registerServerContractBoundaryServices(container, {
    applicationModuleCatalog,
    env,
    paths,
    stateAccess,
    runtimeConfig,
    sourceArchiveService,
    researchWikiLintFinding,
    runtimeRefs,
    appendAuditEvent,
    readAuditEvents: stateStore.readAuditEvents,
    resetAll: stateStore.resetAll,
    materialArchive: container.get("materialArchive"),
    lifecycle,
    logApi: (method, pathname) => apiLogger.info(`${method} ${pathname}`),
    id,
    now
  });

  const feishuConnector = container.get("feishuConnector");
  const feishuLongConnectionService = container.get("feishuLongConnectionService");
  const batchIngestQueue = container.get("batchIngestQueue");
  const contentRelationService = container.get("contentRelationService");
  const recommendationRuntime = container.get("recommendationRuntime");
  const retrievalContracts = container.get("retrievalProjectionContractServices");
  const automationContracts = container.get("automationContractService");
  container.get("entryPresentationJobService");
  const apiRouter = container.get("apiRouter");
  registerDomainEventSubscribers({
    eventBus: container.get("eventBus"),
    audit,
    feishuConnector,
    wikiLintService: automationContracts,
    contentRelationService: retrievalContracts.contentRelationService,
    recommendationService: retrievalContracts.recommendationService,
    searchIndexService: retrievalContracts.searchIndexService,
    enqueuePersistedJob: lifecycle.enqueuePersistedJob,
    entryPresentationJobService: container.get("entryPresentationContractService"),
    serverLogger,
    env
  });

  const { createPersistedJobRunner } = createServerJobRunnerFactory({
    runtimeRefs,
    appendAuditEvent,
    feishuConnector,
    postgresWikiStore,
    readClientState: stateAccess.readClientState,
    researchWikiLintFinding
  });
  await startServerRuntime({
    stateStore,
    postgresWikiStore,
    appendAuditEvent,
    feishuLongConnectionService,
    batchIngestQueue,
    resumePersistedJobs: lifecycle.resumePersistedJobs,
    createPersistedJobRunner,
    jobLogger,
    contentRelationService,
    recommendationService: recommendationRuntime.recommendationService,
    staleDraftArchivalService,
    draftReviewRetentionConfig: getDraftReviewRetentionConfig(env),
    resumableJobTypes: resolveServerResumableJobTypes(
      getRuntimeEnvValue("SERVER_PERSISTED_JOB_RECOVERY_MODE") || "legacy"
    ),
    maintenanceSchedulersEnabled: getRuntimeEnvValue("SERVER_MAINTENANCE_SCHEDULERS_ENABLED") !== "0",
    batchIngestQueueEnabled: getRuntimeEnvValue("SERVER_BATCH_INGEST_QUEUE_ENABLED") !== "0",
    fileSnapshotEnabled: isPostgresFileSnapshotEnabled({ getRuntimeEnvValue })
  });

  const stopApplication = createStopApplication({
    serverLogger,
    markActiveJobsForResume: lifecycle.markActiveJobsForResume,
    batchIngestQueue,
    feishuLongConnectionService
  });
  return {
    applicationModuleCatalog,
    apiRouter,
    host: paths.host,
    isAbortError: lifecycle.isAbortError,
    logger: serverLogger,
    mimeTypes,
    onShutdown: async (signalName) => {
      await applicationModuleCatalog.dispose().catch((error) => {
        serverLogger.error("failed to dispose application modules", error?.stack || error?.message || error);
      });
      await stopApplication(signalName);
    },
    port: paths.port,
    rootDir: paths.rootDir
  };
}

function createLifecycle(jobManager) {
  const {
    runCancelableJob,
    startBackgroundJob,
    enqueuePersistedJob,
    getJobStatus,
    cancelJob,
    resumePersistedJobs,
    markActiveJobsForResume,
    cleanupPersistedJobs,
    throwIfAborted,
    isAbortError,
    signalWithTimeout
  } = jobManager;
  return {
    cancelJob,
    cleanupPersistedJobs,
    enqueuePersistedJob,
    getJobStatus,
    isAbortError,
    markActiveJobsForResume,
    resumePersistedJobs,
    runCancelableJob,
    signalWithTimeout,
    startBackgroundJob,
    throwIfAborted
  };
}

module.exports = {
  createServerBootstrapRuntime
};
