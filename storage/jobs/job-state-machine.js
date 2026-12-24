"use strict";

const { Result } = require("../../shared/result.js");

const TERMINAL_JOB_STATUSES = Object.freeze(["completed", "failed", "cancelled"]);
const EXPLICIT_JOB_OUTCOMES = new Set([
  "published",
  "draft_blocked",
  "publish_failed",
  "execution_failed",
  "cancelled",
  "completed"
]);
const TRANSITIONS = Object.freeze({
  queued: new Set(["queued", "running", "failed", "cancelled"]),
  running: new Set(["running", "queued", "completed", "failed", "cancelled"]),
  completed: new Set(["completed"]),
  failed: new Set(["failed"]),
  cancelled: new Set(["cancelled"])
});

function transitionJobRecord(job = {}, patch = {}, { allowRequeue = false, allowFailedRetry = false } = {}) {
  const from = normalizeStatus(job.status || "queued");
  const to = normalizeStatus(patch.status || from);
  if (!canTransitionJob(from, to, { allowRequeue, allowFailedRetry })) {
    return Result.fail(`非法任务状态迁移：${from} -> ${to}`, { from, to, jobId: job.id || "" });
  }
  const next = { ...job, ...patch, status: to };
  if (to === "running" && from !== "running") {
    next.shutdownAt = "";
    next.shutdownReason = "";
    next.completedAt = "";
    next.error = "";
  }
  if (isTerminalJobStatus(to)) {
    if (from === "running" && job.leaseId && !job.terminalExecution) {
      next.terminalExecution = {
        version: 1,
        jobId: String(job.id || ""),
        leaseId: String(job.leaseId),
        leaseExpiresAt: String(job.leaseExpiresAt || ""),
        terminalStatus: to,
        recordedAt: String(patch.updatedAt || patch.completedAt || "")
      };
    }
    next.leaseId = "";
    next.leaseExpiresAt = "";
    next.shutdownAt = "";
    next.shutdownReason = "";
  }
  next.outcome = patch.outcome || deriveJobOutcome(next);
  return Result.ok(next);
}

function canTransitionJob(from, to, { allowRequeue = false, allowFailedRetry = false } = {}) {
  const source = normalizeStatus(from);
  const target = normalizeStatus(to);
  if (source === "running" && target === "queued" && !allowRequeue) return false;
  if (source === "failed" && target === "queued" && allowFailedRetry) return true;
  return Boolean(TRANSITIONS[source]?.has(target));
}

function deriveJobOutcome(job = {}) {
  const status = normalizeStatus(job.status);
  const result = job.result && typeof job.result === "object" ? job.result : {};
  const explicitOutcome = String(result.outcome || job.outcome || "").trim().toLowerCase();
  if (status === "failed") return explicitOutcome === "publish_failed" ? "publish_failed" : "execution_failed";
  if (status === "cancelled") return "cancelled";
  if (status !== "completed") return "";
  if (EXPLICIT_JOB_OUTCOMES.has(explicitOutcome) && explicitOutcome !== "completed") return explicitOutcome;
  const resultStatus = String(result.status || "").toLowerCase();
  if (resultStatus === "published" || result.entryId) return "published";
  if (isRetainedUnpublishedDraft(result)) return "draft_blocked";
  return "completed";
}

function isRetainedUnpublishedDraft(result = {}) {
  if (!String(result.draftId || "").trim() || String(result.entryId || "").trim()) return false;
  return result.autoApproved === false
    || result.approvalBlocked === true
    || String(result.status || "").toLowerCase() === "draft";
}

function isTerminalJobStatus(status) {
  return TERMINAL_JOB_STATUSES.includes(normalizeStatus(status));
}

function normalizeStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  return TRANSITIONS[status] ? status : "queued";
}

module.exports = {
  TERMINAL_JOB_STATUSES,
  canTransitionJob,
  deriveJobOutcome,
  isRetainedUnpublishedDraft,
  isTerminalJobStatus,
  transitionJobRecord
};
