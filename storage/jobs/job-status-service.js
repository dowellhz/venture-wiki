function createJobStatusService({
  activeJobs,
  completedJobs,
  cleanupCompletedJobs,
  readJobSummaries = null,
  readJobs,
  findJob,
  hydratePersistedJobResult,
  retainProgressEvents,
  sanitizeJobError,
  sanitizeJobPayloadForStatus,
  sanitizeJobResult,
  sanitizeProgressEvent,
  shouldResumeJob
}) {
  async function getJobStatus(payload = {}) {
    cleanupCompletedJobs();
    const jobId = String(payload.jobId || "").trim();
    if (!jobId) {
      return getPersistedJobStatus("");
    }
    const active = activeJobs.get(jobId);
    if (active && !active.executionOwnershipLost && !active.checkpointPersistenceError) {
      return {
        ok: true,
        jobId,
        status: "running",
        type: active.type || "",
        persisted: false,
        resumed: Boolean(active.resumed),
        shutdownAt: active.shutdownAt || "",
        previousShutdownAt: active.previousShutdownAt || "",
        version: Number(active.version || 0),
        leaseId: active.leaseId || "",
        leaseExpiresAt: active.leaseExpiresAt || "",
        outcome: active.outcome || "",
        startedAt: active.startedAt,
        progress: sanitizeProgressEvent(active.progress || null),
        progressEvents: retainProgressEvents(active.progressEvents || [])
      };
    }
    const completed = completedJobs.get(jobId);
    if (completed) return { ok: true, ...completed };
    return getPersistedJobStatus(jobId);
  }

  async function getPersistedJobStatus(jobId) {
    if (!jobId) {
      const activeJobsSummary = await readSummaryJobs({
        statuses: ["queued", "running"],
        order: "oldest",
        limit: 20
      });
      const completedJobsSummary = await readSummaryJobs({
        statuses: ["completed", "failed", "cancelled"],
        limit: 10
      });
      const activePersistedJobs = activeJobsSummary
        .filter((job) => !activeJobs.has(job.id) || activeJobs.get(job.id).executionOwnershipLost || activeJobs.get(job.id).checkpointPersistenceError)
        .map(summarizePersistedActiveJob);
      return {
        ok: true,
        status: "summary",
        activeJobs: [
          ...Array.from(activeJobs.values()).filter(job => !job.executionOwnershipLost && !job.checkpointPersistenceError).map(summarizeActiveJob),
          ...activePersistedJobs
        ],
        completedJobs: completedJobsSummary.map(summarizePersistedCompletedJob)
      };
    }
    const job = await findJob(jobId);
    if (job) {
      return {
        ok: true,
        jobId,
        status: job.status || "running",
        type: job.type || "",
        persisted: true,
        resumable: shouldResumeJob(job, { types: [job.type] }),
        shutdownAt: job.shutdownAt || "",
        version: Number(job.version || 0),
        leaseId: job.leaseId || "",
        leaseExpiresAt: job.leaseExpiresAt || "",
        outcome: job.outcome || "",
        startedAt: job.startedAt || "",
        progress: sanitizeProgressEvent(job.progress || null),
        progressEvents: retainProgressEvents(job.progressEvents || []),
        result: await hydratePersistedJobResult(job.result || null),
        error: sanitizeJobError(job.error || ""),
        completedAt: job.completedAt || ""
      };
    }
    return {
      ok: false,
      jobId,
      status: "missing",
      error: "任务不存在或已过期"
    };
  }

  async function readSummaryJobs(options = {}) {
    if (typeof readJobSummaries === "function") {
      return readJobSummaries(options);
    }
    const jobs = await readJobs();
    const statuses = new Set(Array.isArray(options.statuses) ? options.statuses : []);
    const filtered = jobs.filter((job) => !statuses.size || statuses.has(String(job?.status || "")));
    return filtered.slice(0, Math.max(1, Number(options.limit || filtered.length || 1)));
  }

  function summarizeActiveJob(job) {
    return {
      jobId: job.id,
      status: job.status,
      type: job.type || "",
      payload: sanitizeJobPayloadForStatus(job.payload || null),
      persisted: false,
      resumed: Boolean(job.resumed),
      shutdownAt: job.shutdownAt || "",
      previousShutdownAt: job.previousShutdownAt || "",
      version: Number(job.version || 0),
      leaseId: job.leaseId || "",
      leaseExpiresAt: job.leaseExpiresAt || "",
      startedAt: job.startedAt,
      progress: sanitizeProgressEvent(job.progress || null),
      lastProgress: Array.isArray(job.progressEvents) && job.progressEvents.length
        ? sanitizeProgressEvent(job.progressEvents[job.progressEvents.length - 1])
        : null,
      progressEvents: Array.isArray(job.progressEvents) ? retainProgressEvents(job.progressEvents) : []
    };
  }

  function summarizePersistedActiveJob(job) {
    return {
      jobId: job.id,
      status: job.status,
      startedAt: job.startedAt || "",
      progress: sanitizeProgressEvent(job.progress || null),
      lastProgress: Array.isArray(job.progressEvents) && job.progressEvents.length
        ? sanitizeProgressEvent(job.progressEvents[job.progressEvents.length - 1])
        : null,
      progressEvents: Array.isArray(job.progressEvents) ? retainProgressEvents(job.progressEvents) : [],
      persisted: true,
      type: job.type || "",
      payload: sanitizeJobPayloadForStatus(job.payload || null),
      resumable: true,
      shutdownAt: job.shutdownAt || "",
      version: Number(job.version || 0),
      leaseId: job.leaseId || "",
      leaseExpiresAt: job.leaseExpiresAt || "",
      outcome: job.outcome || ""
    };
  }

  function summarizePersistedCompletedJob(job) {
    return {
      jobId: job.id,
      status: job.status,
      ok: job.status === "completed",
      error: sanitizeJobError(job.error || ""),
      completedAt: job.completedAt || "",
      type: job.type || "",
      outcome: job.outcome || "",
      payload: sanitizeJobPayloadForStatus(job.payload || null),
      result: sanitizeJobResult(job.result || null)
    };
  }

  return { getJobStatus };
}

module.exports = { createJobStatusService };
