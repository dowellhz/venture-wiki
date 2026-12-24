"use strict";

const { Result } = require("../../shared/result.js");
const { isTerminalJobStatus } = require("./job-state-machine.js");

function createPersistedJobEnqueueService({
  id,
  activeJobs,
  completedJobs,
  cleanupCompletedJobs,
  findPersistedJob,
  persistJob,
  sanitizeProgressEvent
}) {
  async function enqueuePersistedJob(jobId, metadata = {}) {
    cleanupCompletedJobs();
    const cleanJobId = String(jobId || id("job")).trim();
    if (!cleanJobId) return Result.fail("jobId 不能为空");
    if (activeJobs.has(cleanJobId)) {
      return duplicateJob(cleanJobId, "running");
    }
    if (completedJobs.has(cleanJobId)) {
      const completed = completedJobs.get(cleanJobId);
      const retryFailed = completed?.status === "failed" && metadata.retryFailed === true;
      if (!retryFailed) return duplicateJob(cleanJobId, completed.status);
      completedJobs.delete(cleanJobId);
    }
    const persisted = await findPersistedJob(cleanJobId);
    if (persisted && ["queued", "running"].includes(String(persisted.status || ""))) {
      return duplicateJob(cleanJobId, persisted.status);
    }
    const failedRetry = resolveFailedRetry(persisted, metadata);
    if (failedRetry.exhausted) {
      return {
        ...duplicateJob(cleanJobId, persisted.status),
        retryExhausted: true
      };
    }
    if (persisted && isTerminalJobStatus(persisted.status) && !failedRetry.allowed) {
      return duplicateJob(cleanJobId, persisted.status);
    }
    const job = buildQueuedJob(cleanJobId, metadata, failedRetry, sanitizeProgressEvent, persisted);
    if (failedRetry.allowed) job.version = persisted.version;
    const saved = await persistJob(job, {
      status: "queued",
      allowFailedRetry: failedRetry.allowed
    });
    if (!saved || saved.conflict || saved.transitionRejected || saved.status !== "queued") {
      return Result.fail("后台任务未能进入队列", {
        jobId: cleanJobId,
        status: saved?.status || persisted?.status || "",
        conflict: Boolean(saved?.conflict || saved?.transitionRejected)
      });
    }
    return {
      ok: true,
      accepted: true,
      queued: true,
      retried: failedRetry.allowed,
      retryAttempt: failedRetry.attempt,
      jobId: cleanJobId,
      status: "queued"
    };
  }

  return { enqueuePersistedJob };
}

function buildQueuedJob(jobId, metadata, failedRetry, sanitizeProgressEvent, persisted = null) {
  const startedAt = new Date().toISOString();
  const progress = sanitizeProgressEvent({
    stage: "queued",
    stageIndex: 0,
    message: "任务已进入后台队列，等待 worker 执行。",
    status: "queued",
    updatedAt: startedAt
  });
  return {
    id: jobId,
    startedAt,
    status: "queued",
    progress,
    progressEvents: [progress],
    type: String(metadata.type || "").trim(),
    payload: failedRetry.allowed
      ? { ...(metadata.payload || {}), _queueFailedRetryAttempt: failedRetry.attempt }
      : metadata.payload || null,
    checkpoint: metadata.checkpoint || (failedRetry.allowed ? persisted?.checkpoint || null : null),
    shutdownAt: "",
    shutdownReason: ""
  };
}

function duplicateJob(jobId, status) {
  return { ok: true, accepted: true, duplicate: true, jobId, status };
}

function resolveFailedRetry(persisted = null, metadata = {}) {
  if (!persisted || persisted.status !== "failed" || metadata.retryFailed !== true) {
    return { allowed: false, exhausted: false, attempt: 0 };
  }
  const previous = Math.max(0, Number(persisted.payload?._queueFailedRetryAttempt) || 0);
  const maxAttempts = Math.max(1, Math.min(Number(metadata.maxFailedRetries) || 1, 5));
  return {
    allowed: previous < maxAttempts,
    exhausted: previous >= maxAttempts,
    attempt: previous + 1
  };
}

module.exports = { createPersistedJobEnqueueService };
