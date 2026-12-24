const { createJobManager } = require("../storage/jobs/job-manager.js");

function createIngestJobLifecycleService(deps = {}) {
  const manager = deps.jobManager || createJobManager(deps);

  return {
    activeCount: () => manager.getActiveJobCount(),
    cancel: (payload) => manager.cancelJob(payload),
    cleanup: (options) => manager.cleanupPersistedJobs(options),
    enqueue: (jobId, metadata) => manager.enqueuePersistedJob(jobId, metadata),
    markForResume: (reason) => manager.markActiveJobsForResume(reason),
    resume: (handlerFactory, options) => manager.resumePersistedJobs(handlerFactory, options),
    run: (jobId, runner, metadata) => manager.startBackgroundJob(jobId, runner, metadata),
    status: (payload) => manager.getJobStatus(payload),
    throwIfAborted: manager.throwIfAborted,
    isAbortError: manager.isAbortError,
    signalWithTimeout: manager.signalWithTimeout
  };
}

module.exports = { createIngestJobLifecycleService };
