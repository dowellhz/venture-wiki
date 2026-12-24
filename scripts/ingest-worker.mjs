import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const {
  ensureRuntimeEnvDefault,
  getCompanyProfileRemediationConfig,
  getCompanyProfileV2Config,
  getRuntimeEnvValue,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { createRemediationReconciliationService, NAMESPACE: REMEDIATION_RECONCILIATION_NAMESPACE } = require("../quality/wiki-lint-remediation-reconciliation-service.js");
const { createWikiLintRemediationRoutingService } = require("../quality/wiki-lint-remediation-routing-service.js");
const { createFactAuditReconciliationService, NAMESPACE: FACT_AUDIT_RECONCILIATION_NAMESPACE } = require("../quality/wiki-lint-fact-audit-reconciliation-service.js");
const { createPersistentCoordinationLease } = require("../shared/persistent-coordination-lease.js");
const { createIngestWorkerCoreRuntime } = require("./ingest-worker-core-runtime.js");
const { resolveIngestWorkerStorageFactory } = require("./ingest-worker-storage-factory.js");
const { createIngestWorkerSearchServer } = require("../ingest/ingest-worker-search-server.js");
const { createIngestWorkerService } = require("../ingest/ingest-worker-service.js");
const {
  createOwnedBatchIngestQueue,
  enabledSchedulers,
  resolveIngestWorkerExecutionConfig,
  resolveIngestWorkerRuntimeUnit
} = require("./ingest-worker-runtime-unit.js");
const {
  createContentWorkerCapabilityRuntime
} = require("./content-worker-capability-runtime.js");
const { getInvalidIngestWorkerJobReason } = require("../ingest/ingest-worker-job-guard.js");
const { runNamedSchedulers } = require("./runtime-scheduler-runner.js");
const {
  createCompanyDirectoryClassificationReconciliationRuntime
} = require("../company/company-directory-classification-reconciliation-runtime.js");
const {
  createIndustryResearchDraftReauditReconciliationRuntime
} = require("../report/industry-research-draft-reaudit-runtime.js");
const { createCorpusFrontierRuntime } = require("../quality/corpus-frontier-runtime.js");
const { createCorpusFrontierScheduler } = require("../quality/corpus-frontier-scheduler.js");
const {
  WEB_CORPUS_FRONTIER_JOB_TYPE,
  createWebCorpusFrontierReconciliationService
} = require("../crawler/web-corpus-frontier-job.js");
const {
  createMaterialVectorIndexRecoveryScheduler,
  createMaterialVectorIndexRecoveryService
} = require("../ingest/material/material-vector-index-recovery.js");
const { VECTOR_INDEX_JOB_TYPE } = require("../ingest/material/material-vector-index-job.js");

const DATA_DIR = path.join(rootDir, "data");
const ENV_FILE = path.join(rootDir, ".env");

await loadEnvFile(ENV_FILE);
ensureRuntimeEnvDefault("POSTGRES_WIKI_POOL_MAX", getRuntimeEnvValue("INGEST_WORKER_POSTGRES_POOL_MAX") || "2");
ensureRuntimeEnvDefault("POSTGRES_VECTOR_POOL_MAX", getRuntimeEnvValue("INGEST_WORKER_POSTGRES_VECTOR_POOL_MAX") || "2");
ensureRuntimeEnvDefault("POSTGRES_POOL_CONNECTION_TIMEOUT_MS", getRuntimeEnvValue("INGEST_WORKER_POSTGRES_CONNECTION_TIMEOUT_MS") || "15000");

const INTERNAL_RESEARCH_SEARCH_PORT = readPositiveIntEnv("INDUSTRY_RESEARCH_SEARCH_PORT", 1235);
const INDUSTRY_JOB_TIMEOUT_MS = readPositiveIntEnv("INGEST_INDUSTRY_JOB_TIMEOUT_MS", 45 * 60 * 1000);
const INGEST_JOB_STALE_RUNNING_MS = readPositiveIntEnv(
  "INGEST_JOB_STALE_RUNNING_MS",
  Math.max(75 * 60 * 1000, INDUSTRY_JOB_TIMEOUT_MS + 15 * 60 * 1000)
);
const RECYCLE_AFTER_JOBS = readNonNegativeIntEnv("INGEST_WORKER_RECYCLE_AFTER_JOBS", 20);
const QUEUE_WARNING_MS = readPositiveIntEnv("INGEST_WORKER_QUEUE_WARNING_MS", 5 * 60 * 1000);
const SOURCE_VECTOR_CLEANUP_MAX_WAIT_MS = readPositiveIntEnv(
  "INGEST_WORKER_SOURCE_VECTOR_CLEANUP_MAX_WAIT_MS",
  2 * 60 * 1000
);
const COMPANY_CLASSIFICATION_RECONCILE_INTERVAL_MS = readPositiveIntEnv(
  "INGEST_WORKER_COMPANY_CLASSIFICATION_RECONCILE_INTERVAL_MS",
  15 * 60 * 1000
);
const COMPANY_CLASSIFICATION_RECONCILE_BATCH_SIZE = readPositiveIntEnv(
  "INGEST_WORKER_COMPANY_CLASSIFICATION_RECONCILE_BATCH_SIZE",
  20
);
const INDUSTRY_DRAFT_REAUDIT_RECONCILE_INTERVAL_MS = readPositiveIntEnv(
  "INGEST_WORKER_INDUSTRY_DRAFT_REAUDIT_RECONCILE_INTERVAL_MS",
  15 * 60 * 1000
);
const INDUSTRY_DRAFT_REAUDIT_RECONCILE_BATCH_SIZE = readPositiveIntEnv(
  "INGEST_WORKER_INDUSTRY_DRAFT_REAUDIT_RECONCILE_BATCH_SIZE",
  10
);
const INDUSTRY_DRAFT_REAUDIT_MAX_ATTEMPTS = readPositiveIntEnv(
  "INGEST_WORKER_INDUSTRY_DRAFT_REAUDIT_MAX_ATTEMPTS",
  2
);
const CORPUS_FRONTIER_INTERVAL_MS = readPositiveIntEnv(
  "CORPUS_FRONTIER_INTERVAL_MS",
  5 * 60 * 1000
);
const CORPUS_FRONTIER_BATCH_SIZE = readPositiveIntEnv("CORPUS_FRONTIER_BATCH_SIZE", 25);
const WEB_CORPUS_FRONTIER_INTERVAL_MS = readPositiveIntEnv(
  "WEB_CORPUS_FRONTIER_INTERVAL_MS",
  5 * 60 * 1000
);
const WEB_CORPUS_FRONTIER_BATCH_SIZE = readPositiveIntEnv("WEB_CORPUS_FRONTIER_BATCH_SIZE", 10);
const WEB_CORPUS_FRONTIER_MAX_PENDING_JOBS = readPositiveIntEnv(
  "WEB_CORPUS_FRONTIER_MAX_PENDING_JOBS",
  50
);
const WEB_CORPUS_FRONTIER_JOB_TIMEOUT_MS = readPositiveIntEnv(
  "WEB_CORPUS_FRONTIER_JOB_TIMEOUT_MS",
  2 * 60 * 1000
);
const MATERIAL_VECTOR_INDEX_RECOVERY_INTERVAL_MS = readPositiveIntEnv(
  "MATERIAL_VECTOR_INDEX_RECOVERY_INTERVAL_MS",
  15 * 1000
);
const MATERIAL_VECTOR_INDEX_RECOVERY_BATCH_SIZE = readPositiveIntEnv(
  "MATERIAL_VECTOR_INDEX_RECOVERY_BATCH_SIZE",
  10
);
const MATERIAL_VECTOR_INDEX_RECOVERY_MAX_RETRIES = readPositiveIntEnv(
  "MATERIAL_VECTOR_INDEX_RECOVERY_MAX_RETRIES",
  3
);
const runtimeUnit = resolveIngestWorkerRuntimeUnit({
  argv: process.argv.slice(2),
  configuredMode: getRuntimeEnvValue("INGEST_WORKER_RUNTIME_UNIT"),
  entryPresentationEnabled: getRuntimeEnvValue("CONTENT_ENTRY_PRESENTATION_ENABLED") === "1",
  industryDocumentEnabled: getRuntimeEnvValue("CONTENT_INDUSTRY_DOCUMENT_ENABLED") === "1"
});
const workerExecution = resolveIngestWorkerExecutionConfig({
  selection: runtimeUnit,
  readValue: getRuntimeEnvValue
});
const POLL_MS = workerExecution.pollMs;
const CONCURRENCY = workerExecution.concurrency;

const coreRuntime = await createIngestWorkerCoreRuntime({
  dataDir: DATA_DIR,
  stateFile: path.join(DATA_DIR, "state.json"),
  auditFile: path.join(DATA_DIR, "audit-log.jsonl"),
  factories: {
    createPostgresRuntimeStorage: resolveIngestWorkerStorageFactory(runtimeUnit)
  }
});
const remediationReconciliation = createRemediationReconciliationService({
  store: coreRuntime.postgresWikiStore,
  routingService: createWikiLintRemediationRoutingService({ store: coreRuntime.postgresWikiStore }),
  lease: createPersistentCoordinationLease({ store: coreRuntime.postgresWikiStore, namespace: REMEDIATION_RECONCILIATION_NAMESPACE }),
  appendAuditEvent: coreRuntime.appendAuditEvent,
  intervalMs: readPositiveIntEnv("WIKI_LINT_REMEDIATION_RECONCILE_INTERVAL_MS", 60000),
  batchSize: readPositiveIntEnv("WIKI_LINT_REMEDIATION_RECONCILE_BATCH_SIZE", 5),
  reportError
});
const factAuditReconciliation = createFactAuditReconciliationService({
  store: coreRuntime.postgresWikiStore,
  lease: createPersistentCoordinationLease({ store: coreRuntime.postgresWikiStore, namespace: FACT_AUDIT_RECONCILIATION_NAMESPACE }),
  appendAuditEvent: coreRuntime.appendAuditEvent,
  intervalMs: readPositiveIntEnv("WIKI_LINT_FACT_AUDIT_RECONCILE_INTERVAL_MS", 60000),
  batchSize: readPositiveIntEnv("WIKI_LINT_FACT_AUDIT_RECONCILE_BATCH_SIZE", 20),
  reportError
});
const materialVectorIndexRecoveryService = createMaterialVectorIndexRecoveryService({
  readFailedJobs: (limit) => coreRuntime.persistentJobStore.readJobSummaries({
    types: [VECTOR_INDEX_JOB_TYPE],
    statuses: ["failed"],
    order: "oldest",
    limit
  }),
  enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
  appendAuditEvent: coreRuntime.appendAuditEvent,
  now: coreRuntime.now,
  batchSize: MATERIAL_VECTOR_INDEX_RECOVERY_BATCH_SIZE,
  maxRetries: MATERIAL_VECTOR_INDEX_RECOVERY_MAX_RETRIES
});
const materialVectorIndexRecoveryScheduler = createMaterialVectorIndexRecoveryScheduler({
  recoveryService: materialVectorIndexRecoveryService,
  intervalMs: MATERIAL_VECTOR_INDEX_RECOVERY_INTERVAL_MS,
  now: coreRuntime.now,
  log,
  reportError
});
const companyDirectoryClassificationReconciliationRuntime =
  createCompanyDirectoryClassificationReconciliationRuntime({
    postgresWikiStore: coreRuntime.postgresWikiStore,
    enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
    appendAuditEvent: coreRuntime.appendAuditEvent,
    intervalMs: COMPANY_CLASSIFICATION_RECONCILE_INTERVAL_MS,
    batchSize: COMPANY_CLASSIFICATION_RECONCILE_BATCH_SIZE,
    log,
    reportError
  });
const industryResearchDraftReauditReconciliationRuntime =
  createIndustryResearchDraftReauditReconciliationRuntime({
    postgresWikiStore: coreRuntime.postgresWikiStore,
    enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
    appendAuditEvent: coreRuntime.appendAuditEvent,
    intervalMs: INDUSTRY_DRAFT_REAUDIT_RECONCILE_INTERVAL_MS,
    batchSize: INDUSTRY_DRAFT_REAUDIT_RECONCILE_BATCH_SIZE,
    maxAttempts: INDUSTRY_DRAFT_REAUDIT_MAX_ATTEMPTS,
    log,
    reportError
  });
const corpusFrontierRuntime = coreRuntime.postgresWikiStore.isEnabled?.()
  ? createCorpusFrontierRuntime({
      postgresWikiStore: coreRuntime.postgresWikiStore,
      enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
      readPendingJobs: () => coreRuntime.persistentJobStore.readJobSummaries({
        types: ["wiki-lint"],
        statuses: ["queued", "running"],
        limit: 200
      }),
      appendAuditEvent: coreRuntime.appendAuditEvent,
      intervalMs: CORPUS_FRONTIER_INTERVAL_MS,
      batchSize: CORPUS_FRONTIER_BATCH_SIZE,
      maxPendingJobs: 200,
      log,
      reportError
    })
  : { scheduler: { runIfDue: async () => ({ ok: true, skipped: true, reason: "postgres_disabled" }) } };
const webCorpusFrontierReconciler = createWebCorpusFrontierReconciliationService({
  corpusStore: coreRuntime.webPageCorpusStore,
  enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
  readPendingJobs: () => coreRuntime.persistentJobStore.readJobSummaries({
    types: [WEB_CORPUS_FRONTIER_JOB_TYPE],
    statuses: ["queued", "running"],
    limit: WEB_CORPUS_FRONTIER_MAX_PENDING_JOBS
  }),
  appendAuditEvent: coreRuntime.appendAuditEvent,
  id: coreRuntime.id,
  now: coreRuntime.now,
  batchSize: WEB_CORPUS_FRONTIER_BATCH_SIZE,
  maxPendingJobs: WEB_CORPUS_FRONTIER_MAX_PENDING_JOBS
});
const webCorpusFrontierScheduler = coreRuntime.postgresWikiStore.isEnabled?.()
  ? createCorpusFrontierScheduler({
      frontierService: webCorpusFrontierReconciler,
      intervalMs: WEB_CORPUS_FRONTIER_INTERVAL_MS,
      log,
      reportError
    })
  : { runIfDue: async () => ({ ok: true, skipped: true, reason: "postgres_disabled" }) };
const contentCapabilities = createContentWorkerCapabilityRuntime({
  selection: runtimeUnit,
  coreRuntime,
  dataDir: DATA_DIR,
  loadRuntime: loadHeavyRuntime,
  readPositiveIntEnv,
  log,
  reportError
});
const ownedSchedulers = [
  ...enabledSchedulers(runtimeUnit, {
  factAudit: factAuditReconciliation,
  remediation: remediationReconciliation,
  companyClassification: companyDirectoryClassificationReconciliationRuntime.scheduler,
  materialVectorIndexRecovery: materialVectorIndexRecoveryScheduler,
  industryDraftReaudit: industryResearchDraftReauditReconciliationRuntime.scheduler,
  corpusFrontier: corpusFrontierRuntime.scheduler,
    webCorpusFrontier: webCorpusFrontierScheduler
  }),
  ...contentCapabilities.schedulers
];
const ownedBatchIngestQueue = createOwnedBatchIngestQueue({
  selection: runtimeUnit,
  isEnabled: () => getRuntimeEnvValue("CONTENT_BATCH_INGEST_QUEUE_ENABLED") === "1",
  loadRuntime: loadHeavyRuntime
});

let runtime = null;
let runtimePromise = null;

const searchServer = createIngestWorkerSearchServer({
  port: INTERNAL_RESEARCH_SEARCH_PORT,
  loadInternalResearchSearchService: async () => (await loadHeavyRuntime()).internalResearchSearchService,
  getInternalToken: () => getRuntimeEnvValue("INTERNAL_API_TOKEN"),
  log,
  reportError
});

const worker = createIngestWorkerService({
  lifecycle: coreRuntime.lifecycle,
  appendAuditEvent: coreRuntime.appendAuditEvent,
  persistentJobStore: coreRuntime.persistentJobStore,
  loadEnvFile,
  loadRuntime: loadHeavyRuntime,
  envFile: ENV_FILE,
  pollMs: POLL_MS,
  concurrency: CONCURRENCY,
  staleRunningMs: INGEST_JOB_STALE_RUNNING_MS,
  industryJobTimeoutMs: INDUSTRY_JOB_TIMEOUT_MS,
  recycleAfterJobs: RECYCLE_AFTER_JOBS,
  queueWarningMs: QUEUE_WARNING_MS,
  sourceVectorCleanupMaxWaitMs: SOURCE_VECTOR_CLEANUP_MAX_WAIT_MS,
  jobExecutionTimeoutMsByType: {
    [WEB_CORPUS_FRONTIER_JOB_TYPE]: WEB_CORPUS_FRONTIER_JOB_TIMEOUT_MS
  },
  jobTypes: runtimeUnit.jobTypes,
  additionalJobRunner: contentCapabilities.createRunner,
  beforePoll: () => runNamedSchedulers(ownedSchedulers),
  getInvalidJobResumeReason: getInvalidIngestWorkerJobReason,
  isCompanyProfileRemediationEnabled: () => (
    getCompanyProfileV2Config().mode === "write"
    && getCompanyProfileRemediationConfig().enabled
  ),
  closeResources: async () => {
    try { await (runtime || await runtimePromise)?.closeCrawlerResources?.(); }
    finally {
      try { await ownedBatchIngestQueue.stop(); }
      finally {
        if (runtimeUnit.startsSearchServer) await searchServer?.close();
      }
    }
  },
  exit: (code) => process.exit(code),
  log,
  reportError
});

process.on("SIGINT", () => worker.shutdown("SIGINT"));
process.on("SIGTERM", () => worker.shutdown("SIGTERM"));
process.on("uncaughtException", (error) => handleFatal(error));
process.on("unhandledRejection", (reason) => handleFatal(reason, "rejection"));

if (runtimeUnit.startsSearchServer) {
  await searchServer.start().catch((error) => {
    reportError(error);
    return null;
  });
}
await ownedBatchIngestQueue.startIfEnabled();
await worker.start();

async function loadHeavyRuntime() {
  if (runtime) return runtime;
  if (!runtimePromise) {
    runtimePromise = Promise.resolve().then(async () => {
      const { createIngestWorkerRuntimeDeps } = require("./ingest-worker-runtime-deps.js");
      runtime = await createIngestWorkerRuntimeDeps({
        rootDir,
        dataDir: DATA_DIR,
        stateFile: path.join(DATA_DIR, "state.json"),
        auditFile: path.join(DATA_DIR, "audit-log.jsonl"),
        materialsDir: path.join(DATA_DIR, "materials"),
        readPositiveIntEnv,
        coreRuntime
      });
      return runtime;
    }).catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

function handleFatal(error, type = "exception") {
  if (coreRuntime.lifecycle.isAbortError(error)) {
    log(`ignored AbortError${type === "rejection" ? " rejection" : ""}: ${error?.message || error}`);
    return;
  }
  reportError(error);
  process.exit(1);
}

function readPositiveIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function readNonNegativeIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function log(message) {
  writeStdout(`[ingest-worker] ${new Date().toISOString()} ${message}`);
}

function reportError(error) {
  writeStderr("[ingest-worker]", error?.stack || error?.message || error);
}
