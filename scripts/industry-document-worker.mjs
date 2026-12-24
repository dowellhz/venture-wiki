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
  getRuntimeEnvValue,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { createIngestWorkerCoreRuntime } = require("./ingest-worker-core-runtime.js");
const { createIndustryDocumentWorkerRuntime } = require("./industry-document-worker-runtime.js");
const {
  INDUSTRY_DOCUMENT_MODULE_CAPABILITIES,
  createIndustryDocumentModule
} = require("../industry-document/module.js");
const {
  composeIndustryDocumentWorkerModules
} = require("./industry-document-worker-composition.js");
const {
  createPaperAnalysisReconciliationService
} = require("../industry-paper/paper-analysis-reconciliation-service.js");
const {
  createIndustryDocumentWorkerHealthStore
} = require("../industry-document/industry-document-worker-health.js");

const dataDir = path.join(rootDir, "data");
const envFile = path.join(rootDir, ".env");
const healthFile = path.join(dataDir, "industry-document-worker-health.json");

await loadEnvFile(envFile);
ensureRuntimeEnvDefault(
  "POSTGRES_WIKI_POOL_MAX",
  getRuntimeEnvValue("INDUSTRY_DOCUMENT_WORKER_POSTGRES_POOL_MAX") || "3"
);
ensureRuntimeEnvDefault(
  "POSTGRES_POOL_CONNECTION_TIMEOUT_MS",
  getRuntimeEnvValue("INDUSTRY_DOCUMENT_WORKER_POSTGRES_CONNECTION_TIMEOUT_MS") || "15000"
);

const coreRuntime = await createIngestWorkerCoreRuntime({
  dataDir,
  stateFile: path.join(dataDir, "state.json"),
  auditFile: path.join(dataDir, "audit-log.jsonl")
});
const paperReconciliationService = createPaperAnalysisReconciliationService({
  reconciliationStore: coreRuntime.paperReconciliationStore,
  jobStore: coreRuntime.persistentJobStore,
  appendAuditEvent: coreRuntime.appendAuditEvent,
  staleAfterMs: readPositiveIntEnv("INDUSTRY_PAPER_STALE_ANALYSIS_MS", 90 * 60 * 1000)
});
const healthStore = createIndustryDocumentWorkerHealthStore({ filePath: healthFile });
let runtime = null;
let runtimePromise = null;

const capability = INDUSTRY_DOCUMENT_MODULE_CAPABILITIES;
const moduleCatalog = await composeIndustryDocumentWorkerModules({
  capabilities: {
    [capability.HEALTH]: healthStore,
    [capability.JOB_LIFECYCLE]: coreRuntime.lifecycle,
    [capability.JOB_REPOSITORY]: coreRuntime.persistentJobStore,
    [capability.RUNTIME_LOADER]: loadHeavyRuntime,
    [capability.WORKER_OPTIONS]: {
      pollMs: readPositiveIntEnv("INDUSTRY_DOCUMENT_WORKER_POLL_MS", 5000),
      concurrency: readPositiveIntEnv("INDUSTRY_DOCUMENT_WORKER_CONCURRENCY", 1),
      queueWarningMs: readPositiveIntEnv("INDUSTRY_DOCUMENT_QUEUE_WARNING_MS", 60_000),
      staleRunningMs: readPositiveIntEnv("INDUSTRY_DOCUMENT_STALE_RUNNING_MS", 75 * 60 * 1000),
      leaseDurationMs: readPositiveIntEnv("INDUSTRY_DOCUMENT_LEASE_MS", 15 * 60 * 1000),
      reconcileStalePaperAnalyses: () => paperReconciliationService.reconcile(),
      reconciliationIntervalMs: readPositiveIntEnv("INDUSTRY_PAPER_RECONCILIATION_INTERVAL_MS", 5 * 60 * 1000),
      refreshConfig: () => loadEnvFile(envFile, { override: true }),
      closeResources: async () => {
        await runtime?.vectorStore?.close?.();
        await coreRuntime.postgresWikiStore?.close?.();
      },
      log,
      reportError,
      exit: (code) => process.exit(code)
    }
  },
  module: createIndustryDocumentModule()
});
const worker = moduleCatalog.getCapability(capability.WORKER);

process.once("SIGINT", () => worker.shutdown("SIGINT"));
process.once("SIGTERM", () => worker.shutdown("SIGTERM"));
process.on("uncaughtException", handleFatal);
process.on("unhandledRejection", (reason) => handleFatal(reason));

await worker.start();

async function loadHeavyRuntime() {
  if (runtime) return runtime;
  if (!runtimePromise) {
    runtimePromise = createIndustryDocumentWorkerRuntime({
      rootDir,
      dataDir,
      stateFile: path.join(dataDir, "state.json"),
      auditFile: path.join(dataDir, "audit-log.jsonl"),
      materialsDir: path.join(dataDir, "materials"),
      readPositiveIntEnv,
      coreRuntime
    }).then((value) => {
      runtime = value;
      return value;
    }).catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

function readPositiveIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function log(message) {
  writeStdout(`[industry-document-worker] ${new Date().toISOString()} ${message}`);
}

function reportError(error) {
  writeStderr("[industry-document-worker]", error?.stack || error?.message || error);
}

function handleFatal(error) {
  reportError(error);
  worker.shutdown("fatal", { exitCode: 1 }).catch(reportError);
}
