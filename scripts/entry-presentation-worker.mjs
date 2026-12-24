import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(rootDir, "data");
const envFile = path.join(rootDir, ".env");
const {
  ensureRuntimeEnvDefault,
  getRuntimeEnvValue,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { createIngestWorkerCoreRuntime } = require("./ingest-worker-core-runtime.js");
const { createEntryPresentationWorkerRuntime } = require("./entry-presentation-worker-runtime.js");
const { createEntryPresentationWorkerService } = require("../report/pptx/entry-presentation-worker-service.js");

await loadEnvFile(envFile);
ensureRuntimeEnvDefault("POSTGRES_WIKI_POOL_MAX", getRuntimeEnvValue("ENTRY_PRESENTATION_WORKER_POSTGRES_POOL_MAX") || "2");
const coreRuntime = await createIngestWorkerCoreRuntime({
  dataDir,
  stateFile: path.join(dataDir, "state.json"),
  auditFile: path.join(dataDir, "audit-log.jsonl")
});
let runtime = null;
const loadRuntime = async () => {
  if (!runtime) runtime = createEntryPresentationWorkerRuntime({ coreRuntime, dataDir, env: process.env });
  return runtime;
};
const worker = createEntryPresentationWorkerService({
  lifecycle: coreRuntime.lifecycle,
  persistentJobStore: coreRuntime.persistentJobStore,
  loadRuntime,
  reconcile: async () => (await loadRuntime()).reconciliationService.reconcile({
    limit: readPositiveInt("ENTRY_PRESENTATION_RECONCILIATION_LIMIT", 1000)
  }),
  pollMs: readPositiveInt("ENTRY_PRESENTATION_WORKER_POLL_MS", 5000),
  concurrency: readPositiveInt("ENTRY_PRESENTATION_WORKER_CONCURRENCY", 1),
  leaseDurationMs: readPositiveInt("ENTRY_PRESENTATION_WORKER_LEASE_MS", 15 * 60 * 1000),
  staleRunningMs: readPositiveInt("ENTRY_PRESENTATION_STALE_RUNNING_MS", 60 * 60 * 1000),
  reconciliationIntervalMs: readPositiveInt("ENTRY_PRESENTATION_RECONCILIATION_INTERVAL_MS", 10 * 60 * 1000),
  closeResources: () => coreRuntime.postgresWikiStore.close?.(),
  log: (message) => writeStdout(`[entry-presentation-worker] ${new Date().toISOString()} ${message}`),
  reportError: (error) => writeStderr("[entry-presentation-worker]", error?.stack || error?.message || error),
  exit: (code) => process.exit(code)
});

process.once("SIGINT", () => worker.shutdown("SIGINT"));
process.once("SIGTERM", () => worker.shutdown("SIGTERM"));
process.on("uncaughtException", (error) => worker.shutdown("fatal", { exitCode: 1 }).catch(() => {
  writeStderr("[entry-presentation-worker]", error?.stack || error);
}));
process.on("unhandledRejection", (error) => worker.shutdown("fatal", { exitCode: 1 }).catch(() => {
  writeStderr("[entry-presentation-worker]", error?.stack || error);
}));

await worker.start();

function readPositiveInt(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
