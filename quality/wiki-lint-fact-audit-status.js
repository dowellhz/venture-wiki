"use strict";
const { FACT_REVIEW_DESIGN_VERSION } = require("./wiki-lint-fact-review-contract.js");
function presentFactAuditStatus(snapshot) {
  const at = Date.parse(snapshot?.observedAt);
  if (!Number.isFinite(at) || !Array.isArray(snapshot.items)) throw new TypeError("Fact audit status observation unavailable");
  return { observedAt: snapshot.observedAt, scope: "published_radar_companies", hasMore: snapshot.hasMore,
    nextCursor: snapshot.nextCursor, items: snapshot.items.map(item => project(item, at)) };
}
function project(item, at) {
  const base = { entryId: item.entryId, title: item.title || item.entryId,
    jobId: item.job?.id || item.marker?.headJobId || "" };
  const state = (status, reason = "", more = {}) => ({ ...base, status, reason, ...more });
  if (item.bindingCount !== 1 || !item.businessTaskId) return state("blocked", "candidate_identity_required");
  const marker = item.marker;
  if (!marker && (!item.expectedSourceCount || item.sourceCount !== item.expectedSourceCount)) return state("blocked", "sources_unavailable");
  if (!marker) return state(item.hasHistory ? "blocked" : "not_scheduled", item.hasHistory ? "history_required" : "awaiting_reconciliation");
  if (marker.version !== 1 || marker.entryId !== item.entryId || marker.businessTaskId !== item.businessTaskId || !marker.headJobId) return state("blocked", "history_required");
  const job = item.job;
  if (!job) return projectRetiredHistory(item, marker, state);
  if (job.id !== marker.headJobId || job.type !== "wiki-lint-fact-audit" || job.entryId !== item.entryId
    || job.businessTaskId !== item.businessTaskId) return state("blocked", "history_required");
  const deadline = Date.parse(job.retryDeadline);
  if (!Number.isSafeInteger(job.attempt) || job.attempt < 1 || !Number.isSafeInteger(job.retryLimit) || job.retryLimit < job.attempt
    || !Number.isFinite(deadline)) return state("blocked", "history_required");
  const detail = { attempt: job.attempt, retryLimit: job.retryLimit, retryDeadline: job.retryDeadline };
  if (job.status === "completed" && item.reviewedInputRevision && item.reviewDesignVersion !== FACT_REVIEW_DESIGN_VERSION) {
    return state(job.attempt >= job.retryLimit || at + 300000 >= deadline ? "blocked" : "waiting", "review_design_changed",
      { ...detail, reviewedInputRevision: item.reviewedInputRevision, reviewDesignVersion: item.reviewDesignVersion || "unknown", currentInputVerified: false });
  }
  if (job.status === "completed") return item.reviewedInputRevision ? state("completed", "submitted_input_only", {
    ...detail, reviewedInputRevision: item.reviewedInputRevision, currentInputVerified: false
  }) : state("blocked", "completed_record_missing", detail);
  if (job.status === "cancelled") return state("cancelled", "cancelled", detail);
  if (job.status === "failed") return state("failed", job.code || "execution_failed", { ...detail, error: job.error || "" });
  if (job.status === "running") {
    const lease = Date.parse(job.leaseExpiresAt);
    return !Number.isFinite(lease) || lease <= at || deadline <= at
      ? state("recovering", deadline <= at ? "deadline_exceeded" : "lease_expired", detail) : state("running", "", detail);
  }
  if (job.status === "queued") {
    if (deadline <= at) return state("blocked", "deadline_exceeded", detail);
    const notBefore = job.notBefore ? Date.parse(job.notBefore) : 0;
    if (!Number.isFinite(notBefore)) return state("blocked", "history_required", detail);
    return notBefore > at ? state("waiting", "retry_delay", { ...detail, nextRunAt: job.notBefore }) : state("queued", "awaiting_worker", detail);
  }
  return state("blocked", "unknown_job_state", detail);
}
function projectRetiredHistory(item, marker, state) {
  if (item.retainedRecord?.jobId !== marker.headJobId || !item.reviewedInputRevision) {
    return state("blocked", "history_retired");
  }
  return state("completed", "retained_result", { reviewedInputRevision: item.reviewedInputRevision,
    reviewDesignVersion: item.retainedRecord.reviewDesignVersion || "unknown", currentInputVerified: false });
}
module.exports = { presentFactAuditStatus };
