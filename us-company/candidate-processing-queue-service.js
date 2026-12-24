"use strict";
const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const TYPE = "us-company-radar-processing";

function createUsCompanyCandidateProcessingQueueService({ enqueuePersistedJob, resumePersistedJobs, runAction,
  acquireProcessingLease = null, now = () => Date.now(), batchTimeoutMs = 1800000,
  scheduleTimeout = setTimeout, cancelTimeout = clearTimeout, processingLeaseRetryOptions = {} }) {
  async function enqueue(payload = {}) {
    if (!enqueuePersistedJob) return Result.fail("US candidate processing queue unavailable");
    return enqueuePersistedJob(`job_us_company_processing_${Math.floor(now() / 900000)}`, {
      type: TYPE, retryFailed: true, maxFailedRetries: 2,
      payload: {
        actor: payload.actor || "US radar worker",
        reason: payload.reason || "candidate-processing",
        resultPersistence: "summary"
      }
    });
  }
  let busy = false;
  async function drain() {
    if (!resumePersistedJobs) return Result.fail("US candidate processing worker unavailable");
    return resumePersistedJobs(job => async context => {
      busy = true;
      try { return await processJob(job, context); }
      finally { busy = false; }
    }, { types: [TYPE], maxResume: 1, reclaimExpiredLeases: true, leaseDurationMs: 90000 });
  }

  async function processJob(job, context) {
    context.signal?.throwIfAborted();
    const previous = context.checkpointData?.usRadarRecovery || job.checkpoint?.usRadarRecovery;
    const attempts = previous?.attempts ?? 0;
    if (!Number.isSafeInteger(attempts) || attempts < 0 || attempts >= 3) {
      return Result.fail("US processing restart budget exhausted", { code: "budget_exhausted", retryable: false });
    }
    await context.checkpoint?.({ usRadarRecovery: { jobId: job.id, attempts: attempts + 1, startedAt: new Date(now()).toISOString() } });
    const release = acquireProcessingLease
      ? await acquireLeaseWithRetry(acquireProcessingLease, context.signal, processingLeaseRetryOptions)
      : null;
    if (acquireProcessingLease && !release) return Result.fail("Another worker owns the US generation slot", { code: "capacity_busy" });
    const deadline = new AbortController();
    const timer = scheduleTimeout(() => deadline.abort(Object.assign(new Error("US processing batch budget exhausted"), {
      code: "budget_exhausted"
    })), batchTimeoutMs);
    try {
      const signal = AbortSignal.any([context.signal, release?.signal, deadline.signal].filter(Boolean));
      const result = await runAction({ ...job.payload, action: "process-existing", executeQueued: true, signal,
        coordinationLease: release?.lease, taskId: job.id });
      return summarizeCandidateProcessingResult(result);
    } finally { cancelTimeout(timer); await release?.(); }
  }
  return { enqueue, drain, isBusy: () => busy };
}

function summarizeCandidateProcessingResult(result = {}) {
  const metrics = result?.metrics && typeof result.metrics === "object" ? result.metrics : {};
  return {
    ok: result?.ok !== false,
    action: String(result?.action || "process-existing"),
    message: String(result?.message || ""),
    error: String(result?.error || ""),
    code: String(result?.code || ""),
    candidateCount: Number(result?.candidateCount ?? result?.radarCandidateCount ?? metrics.totalCandidates ?? metrics.total ?? 0),
    metrics: {
      active: Number(metrics.active || 0),
      discovered: Number(metrics.discovered || 0),
      enriched: Number(metrics.enriched || 0),
      ready: Number(metrics.ready || 0),
      ingesting: Number(metrics.ingesting || 0),
      published: Number(metrics.published || 0),
      linked: Number(metrics.linked || 0),
      archived: Number(metrics.archived || 0),
      failed: Number(metrics.failed || 0)
    }
  };
}

async function acquireLeaseWithRetry(acquireProcessingLease, signal, options = {}) {
  const acquire = withRetry(async () => {
    const release = await acquireProcessingLease();
    if (release) return release;
    const error = new Error("Another worker owns the US generation slot");
    error.code = "capacity_busy";
    throw error;
  }, {
    maxAttempts: 25,
    baseDelayMs: 5000,
    maxDelayMs: 5000,
    backoff: "fixed",
    ...options,
    signal,
    shouldRetry: (error) => error?.code === "capacity_busy"
  });
  try {
    return await acquire();
  } catch (error) {
    if (error?.code === "capacity_busy") return null;
    throw error;
  }
}

module.exports = {
  createUsCompanyCandidateProcessingQueueService,
  summarizeCandidateProcessingResult,
  US_COMPANY_PROCESSING_JOB_TYPE: TYPE
};
