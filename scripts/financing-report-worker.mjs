#!/usr/bin/env node

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(rootDir, "data");
const stateFile = path.join(dataDir, "financing-report-worker-state.json");
const envFile = path.join(rootDir, ".env");
const runOnce = process.argv.includes("--once");

const {
  getFinancingReportWorkerConfig,
  getRuntimeEnvObject,
  applyRuntimeEnvValues: refreshProcessEnv,
  getRuntimeEnvValue
} = require("../shared/runtime-config.js");
const {
  collectDueFinancingReportJobs,
  normalizeFinancingReportWorkerConfig
} = require("../financing-trends/financing-report-schedule-service.js");
const {
  createFinancingReportScheduleManifestService
} = require("../financing-trends/financing-report-schedule-manifest-service.js");
const {
  readEnvFile,
  readPositiveInt
} = require("../radar-company/worker-runtime.js");
const { createIngestWorkerCoreRuntime } = require("./ingest-worker-core-runtime.js");
const {
  createPostgresReportingRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createFinancingReportJobExecutor } = require("./financing-report-job-executor.js");
const { createFinancingReportSchedulerRuntime } = require("./financing-report-scheduler-runtime.js");

await mkdir(dataDir, { recursive: true });
await refreshEnv();

const durable = getRuntimeEnvValue("FINANCING_REPORT_DURABLE_SCHEDULE_ENABLED") === "1";
const logger = createLogger();
const coreRuntime = durable ? await createIngestWorkerCoreRuntime({
  dataDir,
  stateFile: path.join(dataDir, "state.json"),
  auditFile: path.join(dataDir, "audit-log.jsonl"),
  factories: { createPostgresRuntimeStorage: createPostgresReportingRuntimeStorage }
}) : null;
const store = coreRuntime?.postgresWikiStore || null;
if (durable && !store?.isEnabled?.()) throw new Error("Durable financing report scheduler requires PostgreSQL");

const executor = createFinancingReportJobExecutor({
  rootDir,
  getRuntimeEnvObject,
  getRuntimeEnvValue,
  logger
});
const manifestService = durable ? createFinancingReportScheduleManifestService({
  repository: createManifestRepository(store),
  workerId: `financing-report-${process.pid}`,
  leaseMs: readBoundedInt("FINANCING_REPORT_SCHEDULE_LEASE_MS", 30 * 60 * 1000, 60_000, 86_400_000)
}) : null;
const scheduler = createFinancingReportSchedulerRuntime({
  getConfig: getFinancingReportWorkerConfig,
  normalizeConfig: normalizeFinancingReportWorkerConfig,
  collectDueJobs: collectDueFinancingReportJobs,
  executeJob: executor.execute,
  beforeTick: refreshEnv,
  readLegacyState: readWorkerState,
  writeLegacyState: writeWorkerState,
  manifestService,
  durable,
  pollMs: currentPollMs(),
  heartbeatMs: readBoundedInt("FINANCING_REPORT_SCHEDULE_HEARTBEAT_MS", 60_000, 1_000, 3_600_000),
  logger
});

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.on("uncaughtException", (error) => fatal("uncaughtException", error));
process.on("unhandledRejection", (error) => fatal("unhandledRejection", error));

if (runOnce) {
  const result = await scheduler.tick("manual");
  await shutdown("manual", result.ok ? 0 : 1);
} else {
  await scheduler.start();
}

function createManifestRepository(postgresStore) {
  return {
    readRuns: postgresStore.readFinancingReportScheduleRuns,
    claimRun: postgresStore.claimFinancingReportScheduleRun,
    renewRun: postgresStore.renewFinancingReportScheduleRun,
    completeRun: postgresStore.completeFinancingReportScheduleRun,
    failRun: postgresStore.failFinancingReportScheduleRun
  };
}

async function refreshEnv() {
  refreshProcessEnv(await readEnvFile(envFile));
}

async function readWorkerState() {
  try {
    const parsed = JSON.parse(await readFile(stateFile, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : { lastRuns: {} };
  } catch {
    return { lastRuns: {} };
  }
}

async function writeWorkerState(state = {}) {
  await writeFile(stateFile, `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`, "utf8");
}

function currentPollMs() {
  const config = normalizeFinancingReportWorkerConfig(getFinancingReportWorkerConfig());
  return readPositiveInt(Number(config.pollMinutes) * 60 * 1000, 30 * 60 * 1000);
}

function readBoundedInt(name, fallback, minimum, maximum) {
  const value = Number(getRuntimeEnvValue(name));
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

function createLogger() {
  return {
    info: (message) => writeStdout(`[financing-report-worker] ${new Date().toISOString()} ${message}`),
    error: (message) => writeStderr(`[financing-report-worker] ${message}`)
  };
}

async function shutdown(reason, exitCode = 0) {
  await scheduler.close(reason);
  await store?.close?.();
  process.exitCode = exitCode;
}

function fatal(reason, error) {
  logger.error(error?.stack || error?.message || String(error));
  shutdown(reason, 1).catch((failure) => logger.error(failure?.message || String(failure)));
}
