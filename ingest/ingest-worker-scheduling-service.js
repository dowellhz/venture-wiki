"use strict";

const { Result } = require("../shared/result.js");
const {
  resolveIdleAwareJobPriority,
  selectIdleAwareJobTypes
} = require("../storage/jobs/job-scheduling-policy.js");
const { SOURCE_VECTOR_CLEANUP_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");
const {
  BACKGROUND_ONLY_JOB_TYPES,
  DEFAULT_IDLE_JOB_MAX_WAIT_MS_BY_TYPE,
  DEFAULT_JOB_TYPES,
  IDLE_ONLY_JOB_TYPES,
  isServerOwnedRunningFeishuJob
} = require("./ingest-worker-job-scheduling-config.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { summarizeJobQueueMetrics } = require("../storage/jobs/job-queue-metrics-service.js");

const ACTIVE_JOB_STATUSES = new Set(["queued", "running"]);

function createIngestWorkerSchedulingService({
  lifecycle,
  persistentJobStore,
  staleRunningMs,
  staleCleanupIntervalMs,
  sourceVectorCleanupMaxWaitMs,
  idleJobMaxWaitMsByType,
  now,
  reportError,
  log,
  appendAuditEvent = async () => {},
  getWorkerSchedulingStatus = () => ({}),
  queueMetricsIntervalMs = 60 * 1000,
  queueWarningMs = 5 * 60 * 1000,
  jobTypes = DEFAULT_JOB_TYPES
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  let lastStaleCleanupAtMs = resolveNowMs(now);
  let lastQueueMetricsAtMs = 0;
  let overdueIdleTypeCursor = 0;
  const maxWaitMsByType = {
    ...DEFAULT_IDLE_JOB_MAX_WAIT_MS_BY_TYPE,
    [SOURCE_VECTOR_CLEANUP_JOB_TYPE]: sourceVectorCleanupMaxWaitMs,
    ...(idleJobMaxWaitMsByType || {})
  };

  function resetCleanupClock() {
    lastStaleCleanupAtMs = resolveNowMs(now);
  }

  async function maintainPersistedJobsIfDue() {
    const currentNowMs = resolveNowMs(now);
    const intervalMs = Number(staleCleanupIntervalMs);
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) return;
    if (currentNowMs - lastStaleCleanupAtMs < intervalMs) return;
    lastStaleCleanupAtMs = currentNowMs;
    await requeueExpiredRunningJobs(currentNowMs);
    const result = await lifecycle.cleanup({ staleRunningMs, nowMs: currentNowMs }).catch((error) => {
      reportError(error);
      return null;
    });
    if (result?.staleJobs) log(`stale jobs cleaned: ${result.staleJobs}`);
  }

  async function requeueExpiredRunningJobs(currentNowMs) {
    if (typeof persistentJobStore.readRunnableJobs !== "function") return;
    if (typeof persistentJobStore.requeueJob !== "function") return;
    const jobs = await persistentJobStore.readRunnableJobs({
      types: jobTypes,
      statuses: ["running"],
      limit: 500
    }).catch((error) => {
      reportError(error);
      return [];
    });
    const expiredJobs = (Array.isArray(jobs) ? jobs : []).filter((job) => {
      if (!job?.id || job.status !== "running" || isServerOwnedRunningFeishuJob(job)) return false;
      const leaseExpiresAtMs = Date.parse(job.leaseExpiresAt || "");
      return Number.isFinite(leaseExpiresAtMs) && leaseExpiresAtMs <= currentNowMs;
    });
    const updatedAt = new Date(currentNowMs).toISOString();
    const requeued = await Promise.all(expiredJobs.map((job) => persistentJobStore.requeueJob(job.id, {
      expectedVersion: job.version,
      updatedAt,
      shutdownAt: updatedAt,
      shutdownReason: "lease-expired"
    }).catch((error) => {
      reportError(error);
      return null;
    })));
    const changed = requeued.filter(Boolean).length;
    if (changed) log(`expired jobs requeued: ${changed}`);
  }

  async function readQueueForObservation() {
    try {
      const jobs = typeof persistentJobStore.readRunnableJobs === "function"
        ? await persistentJobStore.readRunnableJobs({ types: jobTypes, statuses: ["queued", "running"], limit: 500 })
        : await persistentJobStore.readJobs();
      if (!Array.isArray(jobs)) return Result.fail("Queue reader did not return records", { code: "QUEUE_METRICS_INVALID" });
      return Result.ok({ jobs });
    } catch (error) {
      reportError(error);
      return Result.fail(error, { code: error.code || "QUEUE_METRICS_UNAVAILABLE" });
    }
  }

  async function recordQueueReadFailureIfDue(result) {
    const at = resolveNowMs(now);
    if (at - lastQueueMetricsAtMs < queueMetricsIntervalMs) return;
    lastQueueMetricsAtMs = at;
    await audit.record("ingest.queue.metrics_unavailable", {
      code: result.code, worker: getWorkerSchedulingStatus()
    }).catch(reportError);
  }

  async function observeQueueIfDue() {
    if (resolveNowMs(now) - lastQueueMetricsAtMs < queueMetricsIntervalMs) return;
    const result = await readQueueForObservation();
    if (!result.ok) return recordQueueReadFailureIfDue(result);
    return recordQueueMetricsIfDue(result.jobs);
  }

  async function resolveJobTypes() {
    const result = await readQueueForObservation();
    const jobs = result.ok ? result.jobs : [];
    if (result.ok) await recordQueueMetricsIfDue(jobs);
    else await recordQueueReadFailureIfDue(result);
    const eligibleJobTypes = result.ok
      ? excludeBackgroundTypesWhileOtherWorkIsPending({
        jobs,
        jobTypes,
        backgroundOnlyTypes: BACKGROUND_ONLY_JOB_TYPES,
        nowMs: resolveNowMs(now)
      })
      : jobTypes.filter((type) => !BACKGROUND_ONLY_JOB_TYPES.includes(type));
    const selectedTypes = selectIdleAwareJobTypes({
      jobs,
      jobTypes: eligibleJobTypes,
      idleOnlyTypes: IDLE_ONLY_JOB_TYPES,
      maxWaitMsByType,
      overdueTypeOffset: overdueIdleTypeCursor,
      nowMs: resolveNowMs(now)
    });
    if (selectedTypes.some((type) => IDLE_ONLY_JOB_TYPES.includes(type))) {
      overdueIdleTypeCursor += 1;
    }
    return selectedTypes;
  }

  function resolveJobPriority(job, basePriority) {
    return resolveIdleAwareJobPriority(job, {
      idleOnlyTypes: IDLE_ONLY_JOB_TYPES,
      maxWaitMsByType,
      nowMs: resolveNowMs(now),
      basePriority
    });
  }

  async function recordQueueMetricsIfDue(activeJobs) {
    const currentNowMs = resolveNowMs(now);
    if (currentNowMs - lastQueueMetricsAtMs < queueMetricsIntervalMs) return;
    lastQueueMetricsAtMs = currentNowMs;
    const terminalResult = typeof persistentJobStore.readJobSummaries === "function"
      ? await persistentJobStore.readJobSummaries({ types: jobTypes, statuses: ["completed", "failed"], limit: 500 })
        .then(jobs => Array.isArray(jobs) ? Result.ok({ jobs }) : Result.fail("Invalid terminal history", { code: "QUEUE_HISTORY_INVALID" }))
        .catch(error => Result.fail(error, { code: error.code || "QUEUE_HISTORY_UNAVAILABLE" }))
      : Result.fail("Terminal history reader unavailable", { code: "QUEUE_HISTORY_UNAVAILABLE" });
    const terminalJobs = terminalResult.ok ? terminalResult.jobs : [];
    const metricsByJobType = summarizeJobQueueMetrics([...(activeJobs || []), ...(terminalJobs || [])], {
      nowMs: currentNowMs
    });
    const summary = metricsByJobType.reduce((result, item) => ({
      queued: result.queued + item.queued,
      deferred: result.deferred + item.deferred,
      runnableQueued: result.runnableQueued + item.runnableQueued,
      running: result.running + item.running,
      oldestQueueAgeMs: Math.max(result.oldestQueueAgeMs, item.queueAgeMs.max)
    }), { queued: 0, deferred: 0, runnableQueued: 0, running: 0, oldestQueueAgeMs: 0 });
    const warningMs = Number(queueWarningMs);
    const overdueTypes = Number.isFinite(warningMs) && warningMs > 0
      ? metricsByJobType.filter((item) => item.runnableQueued > 0 && item.queueAgeMs.max >= warningMs)
      : [];
    log(`poll-status active=${Number(lifecycle.activeCount?.() || 0)} queued=${summary.queued} running=${summary.running} oldest_queue_ms=${summary.oldestQueueAgeMs} overdue_types=${overdueTypes.length} runnable_queued=${summary.runnableQueued} deferred=${summary.deferred}`);
    await audit.record("ingest.queue.metrics", {
      windowMs: 60 * 60 * 1000,
      coverage: { activeRows: activeJobs.length, activeMayBeTruncated: activeJobs.length >= 500,
        terminalHistoryAvailable: terminalResult.ok, terminalRows: terminalJobs.length,
        terminalMayBeTruncated: terminalJobs.length >= 500, terminalHistoryErrorCode: terminalResult.code || "" },
      worker: getWorkerSchedulingStatus(),
      jobTypes: metricsByJobType
    }).catch(reportError);
    if (overdueTypes.length) {
      log(`queue-overdue warning_ms=${warningMs} types=${overdueTypes.map((item) => `${item.type}:${item.queueAgeMs.max}`).join(",")}`);
      await audit.record("ingest.queue.overdue", {
        warningMs,
        jobTypes: overdueTypes
      }).catch(reportError);
    }
  }

  return {
    maintainPersistedJobsIfDue,
    observeQueueIfDue,
    requeueExpiredRunningJobs,
    resetCleanupClock,
    resolveJobPriority,
    resolveJobTypes
  };
}

function excludeBackgroundTypesWhileOtherWorkIsPending({
  jobs = [],
  jobTypes = [],
  backgroundOnlyTypes = [],
  nowMs = Date.now()
} = {}) {
  const ownedTypes = new Set(jobTypes);
  const backgroundTypes = new Set(backgroundOnlyTypes);
  const hasOtherWork = (Array.isArray(jobs) ? jobs : []).some((job) => {
    const type = String(job?.type || "");
    if (!ownedTypes.has(type) || backgroundTypes.has(type)) return false;
    if (!ACTIVE_JOB_STATUSES.has(String(job?.status || ""))) return false;
    if (job.status === "queued" && Date.parse(job.payload?.notBefore || "") > nowMs) return false;
    return true;
  });
  return hasOtherWork
    ? jobTypes.filter((type) => !backgroundTypes.has(type))
    : jobTypes;
}

function resolveNowMs(now) {
  const value = Date.parse(typeof now === "function" ? now() : "");
  return Number.isFinite(value) ? value : Date.now();
}

function buildIngestWorkerSchedulingStatus({
  schedulingStatus, lifecycle, concurrency, pollMs, pollPromise, maintenancePromise, now
}) {
  return {
    ...schedulingStatus,
    activeCount: lifecycle.activeCount(), concurrency, pollMs,
    polling: Boolean(pollPromise), maintenanceRunning: Boolean(maintenancePromise),
    maintenanceAgeMs: maintenancePromise
      ? Math.max(0, resolveNowMs(now) - Date.parse(schedulingStatus.maintenanceStartedAt)) : 0
  };
}

module.exports = {
  BACKGROUND_ONLY_JOB_TYPES,
  buildIngestWorkerSchedulingStatus,
  createIngestWorkerSchedulingService,
  excludeBackgroundTypesWhileOtherWorkIsPending,
  IDLE_ONLY_JOB_TYPES
};
