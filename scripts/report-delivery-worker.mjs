#!/usr/bin/env node

import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";
import {
  createMonthlyFinancingReportRunner
} from "../financing-trends/monthly-financing-report-runner.mjs";

const { writeStdout, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const {
  ensureRuntimeEnvDefault,
  getModelConfig,
  getReportDeliverySchedulerConfig,
  getRuntimeEnvObject,
  getRuntimeEnvValue,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { createEntryPdfService } = require("../report/entry-pdf-service.js");
const { createEntryPdfBundleReader } = require("../report/entry-pdf-bundle-reader.js");
const { createWeeklyFinancingService } = require("../weekly-financing/weekly-financing-service.js");
const { createNodeFileStorage } = require("../shared/node-file-storage.js");
const {
  createWeeklyFinancingBriefPublicationService
} = require("../weekly-financing/weekly-financing-brief-publication-service.js");
const {
  createWeeklyFinancingScheduledRunner
} = require("../weekly-financing/weekly-financing-scheduled-runner.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createModelTextGenerationService } = require("../ai/model-text-generation-service.js");
const { createOpenDeepResearchClient } = require("../ai/open-deep-research-client.js");
const { createWeeklyFinancingEmailSender } = require("../weekly-financing/email-sender.js");
const {
  createWeeklyFinancingPublicationEmailAdapter
} = require("../weekly-financing/entry-publication-email-adapter.js");
const {
  createMonthlyFinancingPublicationEmailAdapter
} = require("../financing-trends/monthly-financing-publication-email-adapter.js");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  REPORTING_MODULE_CAPABILITIES,
  createReportingModule
} = require("../report/module.js");
const { createWeeklyFinancingJobContract } = require("../weekly-financing/public.js");
const { createIngestWorkerCoreRuntime } = require("./ingest-worker-core-runtime.js");
const {
  createPostgresReportingRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createPersistedJobWorkerService
} = require("../workflow-runtime/persisted-job-worker-service.js");
const {
  DEFAULT_JOB_STALE_RUNNING_MS,
  MINIMUM_JOB_STALE_RUNNING_MS
} = require("../storage/jobs/job-lease-policy.js");
const {
  collectDueFinancingReportJobs,
  normalizeFinancingReportWorkerConfig
} = require("../financing-trends/financing-report-schedule-service.js");
const { createFinancingReportJobExecutor } = require("./financing-report-job-executor.js");
const { createFinancingReportSchedulerRuntime } = require("./financing-report-scheduler-runtime.js");
const {
  createFinancingReportScheduleJobDispatcher
} = require("../financing-trends/financing-report-scheduled-job.js");

await loadEnvFile(path.join(rootDir, ".env"));
ensureRuntimeEnvDefault(
  "POSTGRES_WIKI_POOL_MAX",
  getRuntimeEnvValue("REPORT_DELIVERY_POSTGRES_POOL_MAX") || "2"
);

const coreRuntime = await createIngestWorkerCoreRuntime({
  dataDir: path.join(rootDir, "data"),
  stateFile: path.join(rootDir, "data/state.json"),
  auditFile: path.join(rootDir, "data/audit-log.jsonl"),
  factories: { createPostgresRuntimeStorage: createPostgresReportingRuntimeStorage }
});
const store = coreRuntime.postgresWikiStore;
if (!store?.isEnabled?.()) throw new Error("Report delivery worker requires PostgreSQL");
const schedulerEnabled = getRuntimeEnvValue("REPORT_DELIVERY_SCHEDULER_ENABLED") === "1";
if (schedulerEnabled && getRuntimeEnvValue("FINANCING_REPORT_DURABLE_SCHEDULE_ENABLED") !== "1") {
  throw new Error("Report delivery scheduler requires FINANCING_REPORT_DURABLE_SCHEDULE_ENABLED=1");
}
const logger = {
  info: (message) => writeStdout(`[report-delivery-worker] ${new Date().toISOString()} ${message}`),
  error: (message) => writeStderr(`[report-delivery-worker] ${message}`)
};
const bundleReader = createEntryPdfBundleReader({ postgresWikiStore: store });
const pdfService = createEntryPdfService({ readEntryPdfBundle: bundleReader.readEntryPdfBundle });
const openDeepResearchClient = createOpenDeepResearchClient({
  readRuntimeEnv: getRuntimeEnvValue,
  getModelConfig,
  appendAuditEvent: coreRuntime.appendAuditEvent,
  signalWithTimeout: coreRuntime.lifecycle.signalWithTimeout,
  isAbortError: coreRuntime.lifecycle.isAbortError
});
const structuredJsonModelService = createStructuredJsonModelService({
  readRuntimeEnv: getRuntimeEnvValue,
  getModelConfig,
  appendAuditEvent: coreRuntime.appendAuditEvent,
  signalWithTimeout: coreRuntime.lifecycle.signalWithTimeout
});
const weeklyStorage = createNodeFileStorage();
const weeklyService = createWeeklyFinancingService({
  emailSender: createWeeklyFinancingEmailSender({ env: getRuntimeEnvObject() }),
  storage: weeklyStorage,
  rootDir,
  postgresWikiStore: store,
  openDeepResearchClient,
  structuredJsonModelService,
  modelTextGenerationService: createModelTextGenerationService({
    getModelConfig,
    appendAuditEvent: coreRuntime.appendAuditEvent,
    signalWithTimeout: coreRuntime.lifecycle.signalWithTimeout,
    fetchImpl: globalThis.fetch.bind(globalThis)
  }),
  entryPdfRenderer: async (entryId) => {
    const result = await pdfService.renderEntryPdf(entryId);
    if (!result.ok) throw new Error(result.error || "Entry PDF 生成失败");
    return result.buffer;
  },
  appendAuditEvent: coreRuntime.appendAuditEvent
});
const weeklyPublicationService = createWeeklyFinancingBriefPublicationService({
  store,
  storage: weeklyStorage,
  rootDir,
  durableDeliveryEnabled: () => getRuntimeEnvValue("WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED") === "1"
});
const weeklyScheduledRunner = createWeeklyFinancingScheduledRunner({
  rootDir,
  storage: weeklyStorage,
  weeklyFinancingService: weeklyService,
  publicationService: weeklyPublicationService,
  durableDeliveryEnabled: () => getRuntimeEnvValue("WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED") === "1",
  logger
});
const monthlyFinancingReportRunner = createMonthlyFinancingReportRunner({
  rootDir,
  store,
  appendAuditEvent: coreRuntime.appendAuditEvent,
  structuredJsonModelService,
  openDeepResearchClient,
  getModelConfig,
  durableDeliveryEnabled: () => getRuntimeEnvValue("MONTHLY_FINANCING_DURABLE_DELIVERY_ENABLED")
});
const scheduledReportExecutor = createFinancingReportJobExecutor({
  rootDir,
  getRuntimeEnvObject,
  getRuntimeEnvValue,
  logger,
  runTrendReport: (args, { signal } = {}) => monthlyFinancingReportRunner.run(args, {
    signal,
    write: logger.info
  }),
  runWeeklyScheduledReport: (job, context = {}) => weeklyScheduledRunner.run(job, context)
});
const deliver = createWeeklyFinancingPublicationEmailAdapter({
  readEntry: store.readEntryById,
  sendExistingDigestEmail: weeklyService.sendExistingDigestEmail
});
const monthlyDeliver = createMonthlyFinancingPublicationEmailAdapter({
  readEntryVersion: readFrozenEntryVersion,
  listRecipients: () => store.listWeeklyFinancingSubscriptions(),
  sendEmail: createWeeklyFinancingEmailSender({ env: getRuntimeEnvObject() }).sendWeeklyDigestEmail
});
const reportingModuleCatalog = await composeApplicationModules({
  capabilities: {
    [REPORTING_MODULE_CAPABILITIES.WEEKLY_DELIVERY]: deliver,
    [REPORTING_MODULE_CAPABILITIES.MONTHLY_DELIVERY]: monthlyDeliver,
    [REPORTING_MODULE_CAPABILITIES.WEEKLY_FINANCING_GENERATION]: weeklyService,
    [REPORTING_MODULE_CAPABILITIES.SCHEDULED_REPORT_EXECUTION]: scheduledReportExecutor,
    [REPORTING_MODULE_CAPABILITIES.RETRY_POLICY]: readDeliveryRetryPolicy()
  },
  modules: [createReportingModule({
    weeklyFinancingJobContract: createWeeklyFinancingJobContract()
  })]
});
const reportingRunner = reportingModuleCatalog.getCapability(REPORTING_MODULE_CAPABILITIES.RUNNER);
const scheduler = schedulerEnabled ? createReportScheduler() : null;
const worker = createPersistedJobWorkerService({
  lifecycle: coreRuntime.lifecycle,
  jobTypes: reportingRunner.jobTypes,
  createRunner: reportingRunner.createRunner,
  pollMs: readBoundedInt("REPORT_DELIVERY_POLL_MS", 5_000, 100, 300_000),
  concurrency: readBoundedInt("REPORT_DELIVERY_CONCURRENCY", 1, 1, 10),
  staleRunningMs: readBoundedInt(
    "REPORT_DELIVERY_STALE_RUNNING_MS",
    DEFAULT_JOB_STALE_RUNNING_MS,
    MINIMUM_JOB_STALE_RUNNING_MS,
    86_400_000
  ),
  logger,
  closeResources: async () => {
    await scheduler?.close("worker-shutdown");
    await reportingModuleCatalog.dispose();
    await store.close?.();
  },
  exit: (code) => { process.exitCode = code; }
});

process.once("SIGINT", () => worker.shutdown("SIGINT"));
process.once("SIGTERM", () => worker.shutdown("SIGTERM"));
process.on("uncaughtException", (error) => handleFatal("uncaughtException", error));
process.on("unhandledRejection", (error) => handleFatal("unhandledRejection", error));

await scheduler?.start();
await worker.start();

async function readFrozenEntryVersion(entryId, entryRevision) {
  return (await store.getEntryVersionByNumber(entryId, entryRevision))?.snapshot || null;
}

function readDeliveryRetryPolicy() {
  return {
    maxAttempts: readBoundedInt("REPORT_DELIVERY_MAX_ATTEMPTS", 3, 1, 10),
    baseDelayMs: readBoundedInt("REPORT_DELIVERY_RETRY_BASE_MS", 1_000, 0, 60_000),
    maxDelayMs: readBoundedInt("REPORT_DELIVERY_RETRY_MAX_MS", 10_000, 0, 300_000)
  };
}

function createReportScheduler() {
  const dispatchService = createFinancingReportScheduleJobDispatcher({
    enqueueJob: coreRuntime.lifecycle.enqueue,
    findJob: coreRuntime.persistentJobStore.findJob,
    maxFailedRetries: readBoundedInt("FINANCING_REPORT_SCHEDULE_MAX_FAILED_RETRIES", 2, 1, 5)
  });
  return createFinancingReportSchedulerRuntime({
    getConfig: getReportDeliverySchedulerConfig,
    normalizeConfig: normalizeFinancingReportWorkerConfig,
    collectDueJobs: collectDueFinancingReportJobs,
    readLegacyState: readLegacyReportState,
    dispatchService,
    durable: true,
    pollMs: readBoundedInt("FINANCING_REPORT_SCHEDULER_POLL_MS", 30 * 60 * 1000, 1_000, 86_400_000),
    logger
  });
}

async function readLegacyReportState() {
  try {
    const parsed = JSON.parse(await readFile(path.join(rootDir, "data/financing-report-worker-state.json"), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : { lastRuns: {} };
  } catch {
    return { lastRuns: {} };
  }
}

function readBoundedInt(name, fallback, minimum, maximum) {
  const value = Number(getRuntimeEnvValue(name));
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

function handleFatal(reason, error) {
  logger.error(error?.stack || error?.message || String(error));
  worker.shutdown(reason, { exitCode: 1 }).catch((failure) => logger.error(failure?.message || String(failure)));
}
