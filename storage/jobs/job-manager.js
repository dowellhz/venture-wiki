const { Result } = require("../../shared/result.js");
const { createStateJobStore } = require("./job-store.js");
const {
  createManagedAbortController,
  isAbortError,
  signalWithTimeout,
  throwIfAborted
} = require("./job-abort.js");
const { createJobContext } = require("./job-context.js");
const { createJobResultPresenter } = require("./job-result-presenter.js");
const { createPersistedJobLifecycle } = require("./persisted-job-lifecycle.js");
const { createPersistedJobService } = require("./persisted-job-service.js");
const { createJobStatusService } = require("./job-status-service.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { createBackgroundJobStarter } = require("./background-job-starter.js");

function createJobManager({
  id,
  appendAuditEvent,
  readState = null,
  writeState = null,
  jobStore = null,
  jobResultStore = null,
  jobResultInlineMaxBytes = 20 * 1024,
  jobHeartbeatIntervalMs = 30 * 1000,
  setHeartbeatTimer = setInterval,
  clearHeartbeatTimer = clearInterval
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const activeJobs = new Map();
  const completedJobs = new Map();
  const completedTtlMs = 30 * 60 * 1000;
  const persistedJobs = jobStore || createStateJobStore({ readState, writeState });
  const {
    hydratePersistedJobResult,
    preparePersistedJobResult,
    retainProgressEvents,
    sanitizeJobError,
    sanitizeJobPayloadForStatus,
    sanitizeJobResult,
    sanitizeProgressEvent
  } = createJobResultPresenter({ jobResultStore, jobResultInlineMaxBytes });
  const {
    buildResumeProgressEvent,
    demoteDeferredRunningJobs,
    isStalePersistedJob,
    markPersistedJobFailed,
    mergeCheckpoint,
    normalizeNonNegativeNumber,
    normalizeOptionalPositiveNumber,
    normalizePersistedRunningJobs,
    normalizePositiveNumber,
    persistedJobListLimit,
    prioritizePersistedJobs,
    shouldResumeJob
  } = createPersistedJobLifecycle({
    activeJobs,
    sanitizeProgressEvent,
    retainProgressEvents
  });
  const backgroundJobDeps = {
    id, audit, activeJobs, completedJobs, cleanupCompletedJobs, buildResumeProgressEvent,
    mergeCheckpoint, retainProgressEvents, sanitizeJobError, sanitizeJobResult, sanitizeProgressEvent,
    persistJob: (...args) => persistJob(...args),
    jobHeartbeatIntervalMs, setHeartbeatTimer, clearHeartbeatTimer
  };
  const startBackgroundJob = createBackgroundJobStarter(backgroundJobDeps);
  const {
    cleanupPersistedJobs,
    enqueuePersistedJob,
    findPersistedJob,
    markActiveJobsForResume,
    persistJob,
    readJobSummaries,
    readJobs,
    resumePersistedJobs
  } = createPersistedJobService({
    id,
    activeJobs,
    completedJobs,
    persistedJobs,
    jobResultStore,
    cleanupCompletedJobs,
    startBackgroundJob,
    preparePersistedJobResult,
    retainProgressEvents,
    sanitizeJobError,
    sanitizeProgressEvent,
    buildResumeProgressEvent,
    demoteDeferredRunningJobs,
    isStalePersistedJob,
    markPersistedJobFailed,
    normalizeNonNegativeNumber,
    normalizeOptionalPositiveNumber,
    normalizePersistedRunningJobs,
    normalizePositiveNumber,
    persistedJobListLimit,
    prioritizePersistedJobs
  });
  const { getJobStatus } = createJobStatusService({
    activeJobs,
    completedJobs,
    cleanupCompletedJobs,
    readJobSummaries,
    readJobs,
    findJob: findPersistedJob,
    hydratePersistedJobResult,
    retainProgressEvents,
    sanitizeJobError,
    sanitizeJobPayloadForStatus,
    sanitizeJobResult,
    sanitizeProgressEvent,
    shouldResumeJob
  });

  async function runCancelableJob(jobId, task) {
    const cleanJobId = String(jobId || id("job")).trim();
    const controller = createManagedAbortController();
    const job = {
      id: cleanJobId,
      controller,
      startedAt: new Date().toISOString(),
      status: "running",
      progress: null,
      progressEvents: []
    };
    const context = createJobContext({
      jobId: cleanJobId,
      controller,
      job,
      mergeCheckpoint,
      persistJob,
      retainProgressEvents,
      sanitizeProgressEvent
    });
    activeJobs.set(cleanJobId, job);
    try {
      return await task(context);
    } catch (error) {
      if (isAbortError(error)) {
        await audit.record("job.cancelled", {
          actor: "用户",
          jobId: cleanJobId,
          reason: "任务已终止"
        });
        return { ok: false, cancelled: true, error: "任务已终止" };
      }
      throw error;
    } finally {
      activeJobs.delete(cleanJobId);
    }
  }

  async function cancelJob(payload) {
    const jobId = String(payload.jobId || "").trim();
    if (!jobId) return Result.fail("jobId 不能为空");
    const job = activeJobs.get(jobId);
    if (!job) {
      const completed = completedJobs.get(jobId);
      if (completed) return { ok: true, alreadyFinished: true, status: completed.status };
      return Result.fail("任务不存在或已结束");
    }
    job.controller.abort();
    activeJobs.delete(jobId);
    await audit.record("job.cancel.requested", {
      actor: payload.actor || "用户",
      jobId
    });
    return { ok: true, cancelled: true };
  }

  function getActiveJobCount() {
    return activeJobs.size;
  }

  function cleanupCompletedJobs() {
    const now = Date.now();
    for (const [jobId, job] of completedJobs.entries()) {
      const completedAt = Date.parse(job.completedAt || "");
      if (Number.isFinite(completedAt) && now - completedAt > completedTtlMs) completedJobs.delete(jobId);
    }
  }

  return {
    runCancelableJob,
    startBackgroundJob,
    enqueuePersistedJob,
    getActiveJobCount,
    getJobStatus,
    cancelJob,
    resumePersistedJobs,
    markActiveJobsForResume,
    cleanupPersistedJobs,
    throwIfAborted,
    isAbortError,
    signalWithTimeout
  };
}

module.exports = { createJobManager };
