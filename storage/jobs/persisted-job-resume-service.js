"use strict";

function createPersistedJobResumeService({
  id,
  activeJobs,
  completedJobs,
  persistedJobs,
  jobResultStore,
  cleanupCompletedJobs,
  startBackgroundJob,
  persistJob,
  safeReadRunnableState,
  sanitizeJobError,
  demoteDeferredRunningJobs,
  normalizeOptionalPositiveNumber,
  normalizePersistedRunningJobs,
  prioritizePersistedJobs,
  defaultJobLeaseMs
} = {}) {
  async function resumePersistedJobs(handlerFactory, options = {}) {
    cleanupCompletedJobs();
    if (options.reclaimExpiredLeases && typeof persistedJobs.claimJob !== "function") {
      throw new TypeError("Expired lease recovery requires atomic job claims");
    }
    const state = await safeReadRunnableState(options);
    const { jobs, staleJobs } = normalizePersistedRunningJobs(state, options);
    if (staleJobs.length) await persistedJobs.writeJobs(state.jobs || []).catch(() => null);
    const resumed = [];
    const claimConflicts = [];
    const deferredJobs = [];
    const unsupportedJobs = [];
    const reconciled = await reconcileTerminalResults(jobs);
    const candidateJobIds = jobs
      .map((job) => job?.id)
      .filter((jobId) => jobId && !reconciled.includes(jobId));
    const maxResume = normalizeOptionalPositiveNumber(options.maxResume);
    const activeCount = maxResume ? countActiveJobs(options) : 0;
    const remainingResume = maxResume ? Math.max(0, maxResume - activeCount) : 0;
    if (maxResume && remainingResume <= 0) return buildSummary();
    const prioritizedJobs = prioritizePersistedJobs(jobs, options);
    for (const job of prioritizedJobs) {
      if (maxResume && resumed.length >= remainingResume) break;
      if (!job?.id || activeJobs.has(job.id) || completedJobs.has(job.id) || reconciled.includes(job.id)) continue;
      const handler = handlerFactory?.(job);
      if (typeof handler !== "function") {
        unsupportedJobs.push(job.id);
        continue;
      }
      const leaseId = id("lease");
      const claimed = typeof persistedJobs.claimJob === "function"
        ? await persistedJobs.claimJob(job.id, {
          expectedVersion: job.version,
          expectedType: job.type,
          expectedPayload: job.payload,
          leaseId,
          leaseDurationMs: options.leaseDurationMs || defaultJobLeaseMs
        })
        : job;
      if (claimed?.deferred === true && claimed.jobId === job.id) {
        deferredJobs.push({ jobId: job.id, reason: claimed.reason, notBefore: claimed.notBefore });
        continue;
      }
      if (!claimed) {
        const outcome = await classifyClaimMiss(job, options.nowMs);
        if (outcome === "terminal") reconciled.push(job.id);
        else claimConflicts.push(job.id);
        continue;
      }
      const claimedHandler = handlerFactory?.(claimed);
      if (typeof claimedHandler !== "function") {
        const error = new Error(`JOB_CLAIM_HANDLER_MISMATCH jobId=${job.id} type=${claimed.type || ""}`);
        error.code = "JOB_CLAIM_HANDLER_MISMATCH";
        error.jobId = job.id;
        throw error;
      }
      startBackgroundJob(claimed.id, claimedHandler, {
        type: claimed.type,
        payload: claimed.payload,
        checkpoint: claimed.checkpoint,
        resumed: true,
        shutdownAt: claimed.shutdownAt || "",
        shutdownReason: claimed.shutdownReason || "",
        leaseId,
        leaseDurationMs: options.leaseDurationMs || defaultJobLeaseMs,
        leaseExpiresAt: claimed.leaseExpiresAt || "",
        version: claimed.version
      });
      resumed.push(claimed.id);
    }
    if (options.demoteDeferredRunning) {
      await requeueDeferredJobs(state, prioritizedJobs, new Set([...resumed, ...deferredJobs.map(job => job.jobId)]), options);
    }
    return buildSummary();

    function buildSummary() {
      return {
        ok: true,
        candidateJobIds,
        resumed,
        claimConflicts,
        deferredJobs,
        unsupportedJobs,
        reconciled,
        staleJobs: staleJobs.map((job) => job.id).filter(Boolean)
      };
    }
  }

  async function classifyClaimMiss(candidate, nowMs = Date.now()) {
    const current = await persistedJobs.findJob(candidate.id);
    if (!current || isTerminalStatus(current.status)) return current ? "terminal" : "conflict";
    const versionChanged = Number(current.version || 0) !== Number(candidate.version || 0);
    const activeLease = current.status === "running" && hasActiveLease(current, nowMs);
    if (versionChanged || activeLease) return "conflict";
    const error = new Error(`JOB_CLAIM_NO_TRANSITION jobId=${candidate.id} status=${current.status} version=${current.version || 0}`);
    error.code = "JOB_CLAIM_NO_TRANSITION";
    error.jobId = candidate.id;
    throw error;
  }

  async function requeueDeferredJobs(state, jobs, resumedIds, options) {
    const candidates = (Array.isArray(jobs) ? jobs : []).filter((job) => (
      job?.id
      && job.status === "running"
      && !activeJobs.has(job.id)
      && !resumedIds.has(job.id)
      && (typeof options.shouldDeferRunningJob !== "function" || options.shouldDeferRunningJob(job) !== false)
    ));
    if (typeof persistedJobs.requeueJob !== "function") {
      const deferred = demoteDeferredRunningJobs(state, jobs, resumedIds, options);
      if (deferred.length) await persistedJobs.writeJobs(state.jobs || []).catch(() => null);
      return deferred;
    }
    const deferred = [];
    for (const job of candidates) {
      const updated = await persistedJobs.requeueJob(job.id, {
        expectedVersion: job.version,
        expectedType: job.type,
        expectedPayload: job.payload,
        shutdownAt: job.shutdownAt || new Date().toISOString(),
        shutdownReason: job.shutdownReason || "deferred-by-priority"
      });
      if (updated) deferred.push(job.id);
    }
    return deferred;
  }

  async function reconcileTerminalResults(jobs = []) {
    if (typeof jobResultStore?.readResultByJobId !== "function") return [];
    const reconciled = [];
    for (const job of Array.isArray(jobs) ? jobs : []) {
      if (job?.status !== "running" || !job.id || activeJobs.has(job.id)) continue;
      const result = await jobResultStore.readResultByJobId(job.id).catch(() => null);
      if (!result || typeof result !== "object") continue;
      const completedAt = new Date().toISOString();
      const failed = result.ok === false;
      await persistJob(job, {
        status: failed ? "failed" : "completed",
        result,
        error: failed ? sanitizeJobError(result.error || "任务执行失败") : "",
        completedAt
      });
      reconciled.push(job.id);
    }
    return reconciled;
  }

  function countActiveJobs(options = {}) {
    const types = new Set((options.types || []).map((type) => String(type || "").trim()).filter(Boolean));
    return Array.from(activeJobs.values()).filter((job) => (
      job?.id
      && (!types.size || types.has(String(job.type || "")))
      && ["queued", "running"].includes(String(job.status || "running"))
    )).length;
  }

  return { resumePersistedJobs };
}

function isTerminalStatus(status) {
  return ["completed", "failed", "cancelled"].includes(String(status || ""));
}

function hasActiveLease(job = {}, nowMs = Date.now()) {
  const leaseExpiresAt = Date.parse(job.leaseExpiresAt || "");
  return Boolean(job.leaseId) && Number.isFinite(leaseExpiresAt) && leaseExpiresAt > nowMs && !job.shutdownAt;
}

module.exports = { createPersistedJobResumeService };
