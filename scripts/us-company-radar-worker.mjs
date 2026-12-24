import path from "node:path";
import { fileURLToPath } from "node:url";

import { createUsCompanyRadarWorkerRuntime } from "./us-company-radar-worker-runtime.mjs";
import leaseModule from "../shared/persistent-coordination-lease.js";
import queueModule from "../us-company/candidate-processing-queue-service.js";
import { createUsCompanyRadarWorkerSchedule } from "../us-company/worker/us-company-radar-worker-schedule.mjs";
import { createUsCompanyRadarWorkerTick } from "../us-company/worker/us-company-radar-worker-tick.mjs";

import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const RUN_ONCE = process.argv.includes("--once");

const runtime = await createUsCompanyRadarWorkerRuntime({ rootDir: ROOT_DIR, dataDir: DATA_DIR });
const lock = leaseModule.createPersistentCoordinationLease({ store: runtime.postgresWikiStore, namespace: "usRadarCoordination" });
const processingQueue = queueModule.createUsCompanyCandidateProcessingQueueService({
  enqueuePersistedJob: runtime.jobManager.enqueuePersistedJob, resumePersistedJobs: runtime.jobManager.resumePersistedJobs,
  acquireProcessingLease: () => lock.acquire("generation"),
  runAction: (payload) => runtime.adminService.runAction(payload)
});
const tick = createUsCompanyRadarWorkerTick({
  adminService: runtime.adminService,
  relationProjectionService: runtime.contentRelationQueueService,
  acquireRunLock: () => lock.acquire("scan"),
  processingQueue,
  setRuntimeConfig: runtime.setRuntimeUsCompanyRadarConfig,
  log
});
const schedule = createUsCompanyRadarWorkerSchedule({
  runIfDue: tick.runIfDue,
  reportFailure,
  getPollMs: runtime.getPollMs,
  getStartupDelayMs: runtime.getStartupDelayMs
});

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

if (RUN_ONCE) {
  tick.runOnce("manual").then(() => stop(0)).catch((error) => {
    reportFailure(error);
    stop(1);
  });
} else {
  log("started");
  schedule.schedule();
}

async function stop(exitCode = 0) {
  tick.markStopping();
  schedule.stop();
  await runtime.jobManager.markActiveJobsForResume("us_radar_worker_shutdown").catch(reportFailure);
  log("stopped");
  process.exit(Number.isFinite(exitCode) ? exitCode : 0);
}

function reportFailure(error) {
  const message = error?.stack || error?.message || String(error);
  writeStderr(`[us-company-radar-worker] ${new Date().toISOString()} ${message}`);
  runtime.stateStore?.appendAuditEvent?.("us_company.radar.worker.error", {
    actor: "US radar worker",
    error: error?.message || String(error)
  }).catch(() => {});
}

function log(message) {
  writeStdout(`[us-company-radar-worker] ${new Date().toISOString()} ${message}`);
}
