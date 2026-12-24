const { withRetry } = require("../../shared/retry.js");
const { assertCheckpointPersisted } = require("../../shared/pipeline-checkpoint-contract.js");
const { filterJobSummaries } = require("./job-summary-filter.js");
const { deriveJobOutcome, isTerminalJobStatus } = require("./job-state-machine.js");
const { createPersistedJobEnqueueService } = require("./persisted-job-enqueue-service.js");
const { createPersistedJobResumeService } = require("./persisted-job-resume-service.js");
const { isDeepStrictEqual } = require("node:util");
const { DEFAULT_JOB_LEASE_MS } = require("./job-lease-policy.js");

function createPersistedJobService({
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
}) {
  // Per-execution write ordering; cross-process ownership remains the store's lease/version contract.
  const pendingWrites = new WeakMap();
  const { safeReadState, safeReadRunnableState } = createPersistedJobReaders(persistedJobs);
  const cleanupPersistedJobs = createPersistedJobCleanup({
    persistedJobs, jobResultStore, safeReadState, isStalePersistedJob, markPersistedJobFailed,
    normalizePositiveNumber, normalizeNonNegativeNumber, normalizeOptionalPositiveNumber,
    persistedJobListLimit
  });
  const { enqueuePersistedJob } = createPersistedJobEnqueueService({
    id,
    activeJobs,
    completedJobs,
    cleanupCompletedJobs,
    findPersistedJob: (...args) => findPersistedJob(...args),
    persistJob: (...args) => persistJob(...args),
    sanitizeProgressEvent
  });
  const { resumePersistedJobs } = createPersistedJobResumeService({
    id,
    activeJobs,
    completedJobs,
    persistedJobs,
    jobResultStore,
    cleanupCompletedJobs,
    startBackgroundJob,
    persistJob: (...args) => persistJob(...args),
    safeReadRunnableState,
    sanitizeJobError,
    demoteDeferredRunningJobs,
    normalizeOptionalPositiveNumber,
    normalizePersistedRunningJobs,
    prioritizePersistedJobs,
    defaultJobLeaseMs: DEFAULT_JOB_LEASE_MS
  });
  async function markActiveJobsForResume(reason = "server_shutdown") {
    const jobs = Array.from(activeJobs.values());
    const shutdownAt = new Date().toISOString();
    const results = await Promise.all(jobs.map(async (job) => {
      await job.stopHeartbeat?.();
      job.shutdownAt = shutdownAt;
      job.shutdownReason = reason;
      const persisted = await persistJob(job, {
        status: "running",
        shutdownAt,
        shutdownReason: reason,
        persistenceKind: "shutdown"
      }).catch(() => null);
      return {
        id: job.id,
        persisted: Boolean(persisted && !persisted.conflict && persisted.shutdownAt)
      };
    }));
    const failedJobIds = results.filter((result) => !result.persisted).map((result) => result.id);
    return { ok: failedJobIds.length === 0, activeJobs: jobs.length, shutdownAt, failedJobIds };
  }

  async function readJobs() {
    return (await safeReadState()).jobs || [];
  }

  async function readJobSummaries(options = {}) {
    try {
      if (typeof persistedJobs.readJobSummaries === "function") {
        return await persistedJobs.readJobSummaries(options);
      }
      return filterJobSummaries(await persistedJobs.readJobs(), options);
    } catch {
      return [];
    }
  }

  async function findPersistedJob(jobId) {
    return persistedJobs.findJob(jobId);
  }

  function persistJob(job, patch = {}) {
    if (!job?.id) return Promise.resolve(null);
    if (!pendingWrites.has(job)) pendingWrites.set(job, { pending: Promise.resolve(), revision: 0 });
    const writes = pendingWrites.get(job);
    const revision = writes.revision;
    const operation = writes.pending.then(async () => {
      if (job.checkpointPersistenceError) return { conflict: true, error: job.checkpointPersistenceError.message };
      if (revision !== writes.revision) throw writes.error;
      try {
        const result = await persistJobRecord(job, patch);
        if (patch.persistenceKind === "checkpoint") {
          try { assertCheckpointPersisted(result); } catch (error) {
            writes.revision += 1;
            writes.error = error;
          }
        }
        return result;
      } catch (error) {
        writes.revision += 1;
        writes.error = error;
        throw error;
      }
    });
    writes.pending = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function persistJobRecord(job, patch = {}) {
    if (!job?.id) return null;
    const now = new Date().toISOString();
    const persistedResult = await preparePersistedJobResult(patch.result || job.result || null, {
      jobId: job.id,
      type: job.type || "",
      payload: job.payload || null
    });
    const record = {
      id: job.id,
      type: job.type || "",
      status: patch.status || job.status || "running",
      payload: job.payload || null,
      checkpoint: typeof patch.updateCheckpoint === "function"
        ? patch.updateCheckpoint(job.checkpoint || null) : job.checkpoint || null,
      progress: sanitizeProgressEvent(job.progress || null),
      progressEvents: retainProgressEvents(job.progressEvents || []),
      result: persistedResult,
      error: sanitizeJobError(patch.error || ""),
      createdAt: job.createdAt || job.startedAt || now,
      startedAt: job.startedAt || now,
      updatedAt: now,
      heartbeatAt: now,
      completedAt: patch.completedAt || "",
      shutdownAt: patch.shutdownAt || job.shutdownAt || "",
      shutdownReason: patch.shutdownReason || "",
      version: job.version,
      leaseId: job.leaseId || "",
      leaseExpiresAt: isTerminalJobStatus(patch.status || job.status)
        ? ""
        : new Date(Date.now() + (job.leaseDurationMs || DEFAULT_JOB_LEASE_MS)).toISOString()
    };
    record.outcome = patch.outcome || deriveJobOutcome(record);
    let persisted;
    try {
      if (isTerminalJobStatus(record.status) && typeof persistedJobs.finalizeJob === "function") {
        persisted = await persistedJobs.finalizeJob(record);
      } else {
        persisted = await persistNonTerminalRecord(record, {
          leaseDurationMs: job.leaseDurationMs,
          retryOnConflict: ["heartbeat", "shutdown"].includes(patch.persistenceKind),
          persistenceKind: patch.persistenceKind,
          allowFailedRetry: patch.allowFailedRetry === true
        });
      }
    } catch (error) {
      if (patch.persistenceKind === "checkpoint") {
        // The write may have committed before its response was lost. Never let
        // heartbeats or finalization replace that unknown checkpoint with old data.
        job.checkpointPersistenceError = error;
        job.controller?.abort(error);
      }
      throw error;
    }
    if (patch.persistenceKind === "checkpoint" && persisted?.conflict) {
      const error = Object.assign(new Error("权威 checkpoint 已由并发写入推进，当前执行停止"), {
        code: "JOB_CHECKPOINT_VERSION_CONFLICT",
        retryable: false
      });
      job.checkpointPersistenceError = error;
      job.controller?.abort(error);
    }
    if (patch.persistenceKind === "checkpoint" && persisted !== false && persisted?.ok !== false && !persisted?.conflict) {
      job.checkpoint = structuredClone(record.checkpoint);
    }
    if (persisted && persisted.ok !== false && !persisted.conflict && typeof persisted === "object") {
      if (["heartbeat", "shutdown"].includes(patch.persistenceKind)
        && Object.hasOwn(persisted, "checkpoint")) job.checkpoint = structuredClone(persisted.checkpoint);
      if (persisted.version !== undefined) job.version = persisted.version;
      if (persisted.leaseExpiresAt !== undefined) job.leaseExpiresAt = persisted.leaseExpiresAt;
      if (persisted.outcome !== undefined) job.outcome = persisted.outcome;
    }
    return persisted;
  }

  async function persistNonTerminalRecord(record, {
    leaseDurationMs = DEFAULT_JOB_LEASE_MS,
    retryOnConflict = false,
    persistenceKind = "",
    allowFailedRetry = false
  } = {}) {
    const run = withRetry(async () => {
      const persisted = await persistedJobs.upsertJob(record, { allowFailedRetry,
        persistenceKind,
        ...(record.status === "running" && record.leaseId ? { leaseDurationMs } : {})
      });
      if (!persisted?.conflict || isTerminalJobStatus(persisted.status) || !retryOnConflict) return persisted;
      if (persisted.leaseId !== record.leaseId) return persisted;
      if (persisted.type !== record.type || !isDeepStrictEqual(persisted.payload, record.payload)) return persisted;
      const leaseExpiry = Date.parse(persisted.leaseExpiresAt);
      if (Number.isFinite(leaseExpiry) && leaseExpiry <= Date.now()) return persisted;
      record.version = persisted.version;
      const error = new Error("job_version_conflict");
      error.retryable = true;
      throw error;
    }, {
      maxAttempts: 3,
      baseDelayMs: 0,
      backoff: "fixed",
      shouldRetry: (error) => error?.retryable === true
    });
    return run();
  }

  return {
    buildResumeProgressEvent, cleanupPersistedJobs, enqueuePersistedJob, findPersistedJob,
    markActiveJobsForResume, persistJob, readJobSummaries, readJobs, resumePersistedJobs
  };
}

function createPersistedJobCleanup(deps) {
  return async function cleanupPersistedJobs(options = {}) {
    const maxAgeMs = deps.normalizePositiveNumber(options.maxAgeMs, 7 * 24 * 60 * 60 * 1000);
    const maxCompleted = deps.normalizeNonNegativeNumber(options.maxCompleted, 80);
    const protectedIndustryFailures = deps.normalizeNonNegativeNumber(options.protectedIndustryFailures, 20);
    const staleRunningMs = deps.normalizeOptionalPositiveNumber(options.staleRunningMs);
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    if (typeof deps.persistedJobs.cleanupJobs === "function") {
      const cleanup = await deps.persistedJobs.cleanupJobs({
        classificationRecoveryRetentionMs: options.classificationRecoveryRetentionMs,
        maxAgeMs, maxCompleted, protectedIndustryFailures, staleRunningMs, nowMs
      });
      if (cleanup?.ok) return {
        ok: true,
        removedJobs: Number(cleanup.removedJobs || 0),
        staleJobs: Number(cleanup.staleJobs || 0),
        deletedResultRefs: await deleteResultRefs(deps.jobResultStore, cleanup.resultRefs || [])
      };
    }
    const state = await deps.safeReadState();
    const jobs = Array.isArray(state.jobs) ? state.jobs : [];
    const terminalJobs = [];
    const kept = [];
    const staleRunning = [];
    for (const job of jobs) {
      if (!["completed", "failed", "cancelled"].includes(String(job?.status || ""))) {
        if (deps.isStalePersistedJob(job, { nowMs, staleRunningMs })) {
          staleRunning.push(deps.markPersistedJobFailed(job, nowMs, "任务长时间无心跳，已自动终止。"));
        } else kept.push(job);
        continue;
      }
      terminalJobs.push(job);
    }
    const sortedTerminalJobs = terminalJobs.slice().sort(compareNewestJob);
    const protectedRanks = buildProtectedIndustryFailureRanks(sortedTerminalJobs);
    let regularRank = 0;
    const keepTerminalIds = new Set();
    const removed = [];
    for (const job of sortedTerminalJobs) {
      const completedAtMs = Date.parse(job.completedAt || job.updatedAt || job.startedAt || "");
      const tooOld = Number.isFinite(completedAtMs) && nowMs - completedAtMs > maxAgeMs;
      const protectedRank = protectedRanks.get(job.id);
      const tooMany = protectedRank ? protectedRank > protectedIndustryFailures : (++regularRank > maxCompleted);
      if (tooOld || tooMany) removed.push(job);
      else keepTerminalIds.add(job.id);
    }
    state.jobs = [...kept, ...staleRunning, ...terminalJobs.filter(job => keepTerminalIds.has(job.id))]
      .slice(0, deps.persistedJobListLimit());
    await deps.persistedJobs.writeJobs(state.jobs);
    return {
      ok: true,
      removedJobs: removed.length,
      staleJobs: staleRunning.length,
      deletedResultRefs: await deleteResultRefs(deps.jobResultStore, removed.map(job => job?.result?.resultRef))
    };
  };
}

function compareNewestJob(a, b) {
  return Date.parse(b.completedAt || b.updatedAt || b.startedAt || "")
    - Date.parse(a.completedAt || a.updatedAt || a.startedAt || "");
}

function buildProtectedIndustryFailureRanks(jobs = []) {
  const ranks = new Map();
  let rank = 0;
  for (const job of jobs) {
    if (!isProtectedIndustryFailure(job)) continue;
    rank += 1;
    ranks.set(job.id, rank);
  }
  return ranks;
}

function isProtectedIndustryFailure(job = {}) {
  return job.status === "failed"
    && job.type === "ingest-materials"
    && String(job.payload?.entryType || "") === "行业";
}

async function deleteResultRefs(jobResultStore, resultRefs = []) {
  const deletedResultRefs = [];
  if (!jobResultStore?.deleteResult) return deletedResultRefs;
  for (const resultRef of resultRefs) {
    if (!resultRef) continue;
    await jobResultStore.deleteResult(resultRef).then(() => {
      deletedResultRefs.push(resultRef);
    }).catch(() => {});
  }
  return deletedResultRefs;
}

function createPersistedJobReaders(persistedJobs) {
  return {
    safeReadState: async () => {
      try {
        return { jobs: await persistedJobs.readJobs() };
      } catch {
        return { jobs: [] };
      }
    },
    safeReadRunnableState: async (options = {}) => {
      if (typeof persistedJobs.readRunnableJobs === "function") {
        return {
          jobs: await persistedJobs.readRunnableJobs({
            types: options.types,
            statuses: ["queued", "running"],
            limit: options.limit || 500
          })
        };
      }
      return { jobs: await persistedJobs.readJobs() };
    }
  };
}

module.exports = { createPersistedJobService };
