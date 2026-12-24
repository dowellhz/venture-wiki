const { createManagedAbortController, isAbortError } = require("./job-abort.js");
const { createJobContext } = require("./job-context.js");
const { withRetry } = require("../../shared/retry-core.js");
const { deriveJobOutcome } = require("./job-state-machine.js");
const { stopIfExecutionOwnershipLost } = require("./job-execution-ownership.js");

function createBackgroundJobStarter(deps) {
  return function startBackgroundJob(jobId, task, metadata = {}) {
    const d = deps;
    d.cleanupCompletedJobs();
    const cleanJobId = String(jobId || d.id("job")).trim();
    const duplicate = d.activeJobs.get(cleanJobId) || d.completedJobs.get(cleanJobId);
    if (duplicate) {
      return { ok: true, accepted: true, duplicate: true, jobId: cleanJobId, status: duplicate.status };
    }
    const controller = createManagedAbortController();
    const leaseId = String(metadata.leaseId || d.id("lease")).trim();
    const job = {
      id: cleanJobId, controller, startedAt: new Date().toISOString(), status: "running",
      progress: null, progressEvents: [], type: String(metadata.type || "").trim(),
      payload: metadata.payload || null, checkpoint: metadata.checkpoint || null,
      resumed: Boolean(metadata.resumed), previousShutdownAt: metadata.shutdownAt || "",
      shutdownAt: "", shutdownReason: "", leaseId,
      leaseDurationMs: metadata.leaseDurationMs,
      leaseExpiresAt: metadata.leaseExpiresAt || "", version: metadata.version
    };
    if (job.resumed) {
      const event = d.buildResumeProgressEvent(metadata, job);
      job.progress = event;
      job.progressEvents = [event];
    }
    const context = createJobContext({
      jobId: cleanJobId, controller, job, mergeCheckpoint: d.mergeCheckpoint,
      persistJob: d.persistJob, retainProgressEvents: d.retainProgressEvents,
      sanitizeProgressEvent: d.sanitizeProgressEvent
    });
    d.activeJobs.set(cleanJobId, job);
    const initialPersistence = d.persistJob(job, { status: "running" });
    const heartbeat = createJobHeartbeat(d, job, initialPersistence);
    job.stopHeartbeat = heartbeat.stop;
    Promise.resolve(initialPersistence).then((persisted) => {
      if (persisted?.conflict) {
        const error = new Error("任务执行权已变化，未启动过期执行");
        error.code = "JOB_EXECUTION_LEASE_LOST";
        throw error;
      }
      return task(context);
    }).then(
      async (result) => {
        await heartbeat.stop();
        return completeBackgroundJob(d, cleanJobId, job, result);
      },
      async (error) => {
        await heartbeat.stop();
        return failBackgroundJob(d, cleanJobId, job, error);
      }
    );
    return { ok: true, accepted: true, jobId: cleanJobId, status: "running" };
  };
}

function createJobHeartbeat(d, job, initialPersistence) {
  const intervalMs = normalizeHeartbeatInterval(d.jobHeartbeatIntervalMs);
  const setTimer = d.setHeartbeatTimer || setInterval;
  const clearTimer = d.clearHeartbeatTimer || clearInterval;
  let stopped = false;
  let heartbeatFailureReported = false;
  let pending = Promise.resolve(initialPersistence).catch(() => null).finally(() => {
    pending = null;
  });
  const timer = setTimer(() => {
    if (stopped || pending || ["completed", "failed", "cancelled"].includes(String(job.status || ""))) return;
    pending = Promise.resolve(d.persistJob(job, {
      status: "running",
      persistenceKind: "heartbeat"
    })).then((result) => {
      const ownershipError = stopIfExecutionOwnershipLost(job, result);
      if (ownershipError) throw ownershipError;
      heartbeatFailureReported = false;
      return result;
    }).catch(async (error) => {
      const ownershipError = stopIfExecutionOwnershipLost(job, null);
      if (ownershipError) {
        stopped = true;
        clearTimer(timer);
      }
      if (!heartbeatFailureReported) {
        heartbeatFailureReported = true;
        await d.audit.record(ownershipError ? "job.execution_ownership_lost" : "job.heartbeat_failed", {
          actor: "后台任务",
          jobId: job.id,
          reason: d.sanitizeJobError(error?.message || String(error || "心跳写入失败"))
        }).catch(() => null);
      }
      return null;
    }).finally(() => {
      pending = null;
    });
  }, intervalMs);
  timer?.unref?.();
  return {
    async stop() {
      if (stopped) return pending || undefined;
      stopped = true;
      clearTimer(timer);
      await (pending || Promise.resolve());
    }
  };
}

function normalizeHeartbeatInterval(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 30 * 1000;
}

async function completeBackgroundJob(d, jobId, job, result) {
  const completedAt = new Date().toISOString();
  const failed = result && typeof result === "object" && result.ok === false;
  const status = failed ? "failed" : "completed";
  const reason = failed ? d.sanitizeJobError(result?.error || "任务执行失败") : "";
  if (failed) d.audit.record("job.failed", { actor: "后台任务", jobId, reason }).catch(() => {});
  markTerminalJob(job, { status, result, error: reason, completedAt });
  const completed = {
    id: jobId, status, ok: !failed, ...(reason ? { error: reason } : {}),
    result: d.sanitizeJobResult(result), progress: d.sanitizeProgressEvent(job.progress || null),
    progressEvents: d.retainProgressEvents(job.progressEvents), completedAt
  };
  completed.outcome = deriveJobOutcome({ ...job, ...completed, result });
  job.outcome = completed.outcome;
  const persistenceError = await persistTerminalJob(d, job, {
    status,
    result,
    outcome: completed.outcome,
    ...(reason ? { error: reason } : {}),
    completedAt
  });
  if (persistenceError?.conflict) d.completedJobs.delete(jobId);
  else {
    if (persistenceError) completed.terminalPersistenceError = persistenceError;
    d.completedJobs.set(jobId, completed);
  }
  d.activeJobs.delete(jobId);
}

async function failBackgroundJob(d, jobId, job, error) {
  const cancelled = isAbortError(error);
  const status = cancelled ? "cancelled" : "failed";
  const reason = cancelled ? "任务已终止" : d.sanitizeJobError(error.message || String(error));
  await d.audit.record(cancelled ? "job.cancelled" : "job.failed", {
    actor: cancelled ? "用户" : "后台任务", jobId, reason
  }).catch(() => {});
  const completedAt = new Date().toISOString();
  markTerminalJob(job, { status, error: reason, completedAt });
  const completed = {
    id: jobId, status, ok: false, ...(cancelled ? { cancelled: true } : {}), error: reason,
    progress: d.sanitizeProgressEvent(job.progress || null),
    progressEvents: d.retainProgressEvents(job.progressEvents), completedAt
  };
  completed.outcome = deriveJobOutcome({ ...job, ...completed });
  job.outcome = completed.outcome;
  const persistenceError = await persistTerminalJob(d, job, {
    status,
    error: reason,
    outcome: completed.outcome,
    completedAt
  });
  if (persistenceError?.conflict) d.completedJobs.delete(jobId);
  else {
    if (persistenceError) completed.terminalPersistenceError = persistenceError;
    d.completedJobs.set(jobId, completed);
  }
  d.activeJobs.delete(jobId);
}

async function persistTerminalJob(d, job, patch) {
  const persist = withRetry(() => d.persistJob(job, patch), {
    maxAttempts: 3,
    baseDelayMs: 50,
    maxDelayMs: 200,
    backoff: "exponential"
  });
  try {
    const persisted = await persist();
    if (persisted?.conflict) {
      await d.audit.record("job.terminal_write_conflict", {
        actor: "后台任务", jobId: job.id, attemptedStatus: patch.status,
        currentStatus: persisted.status || "", currentVersion: persisted.version
      }).catch(() => {});
      return { conflict: true };
    }
    return "";
  } catch (error) {
    const reason = d.sanitizeJobError(error?.message || String(error || "终态持久化失败"));
    await d.audit.record("job.terminal_persistence_failed", {
      actor: "后台任务",
      jobId: job.id,
      status: patch.status,
      reason
    }).catch(() => {});
    return reason;
  }
}

function markTerminalJob(job, { status, result = null, error = "", completedAt }) {
  Object.assign(job, {
    status,
    result,
    error,
    completedAt,
    updatedAt: completedAt,
    heartbeatAt: completedAt
  });
}

module.exports = { createBackgroundJobStarter };
