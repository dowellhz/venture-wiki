"use strict";
const { validateRemediationChain } = require("./wiki-lint-remediation-chain.js");
const { remediationRetryBlockReason } = require("./wiki-lint-remediation-queue-policy.js");
const { planLintRemediations } = require("./wiki-lint-remediation-planner.js");
function presentRemediationStatus(snapshot) {
  const at = Date.parse(snapshot?.observedAt);
  if (!Number.isFinite(at) || !Array.isArray(snapshot.items)) throw new TypeError("Remediation status observation unavailable");
  const items = snapshot.items.map(item => {
    const base = { findingId: item.findingId, entryId: item.entryId, title: item.title || item.entryId,
      findingStatus: item.finding?.status || "unknown" };
    const row = (status, reason, nextAction, detail = {}) => ({ ...base, status, reason, nextAction, ...detail });
    if (item.bindingCount !== 1 || !item.businessTaskId) return { ...base, tasks: [row("blocked", "candidate_identity_required", "verify_identity")] };
    if (item.projectionValid !== true || !Array.isArray(item.chains) || item.chains.length > 16) return { ...base, tasks: [row("blocked", "history_required", "inspect_history")] };
    const tasks = item.chains.map(chain => projectChain(chain || {}, item, at, snapshot.enabled, row));
    if (!tasks.length) {
      const automatic = isAutomaticFinding(item.finding);
      tasks.push(item.hasHistory ? row("blocked", "history_required", "inspect_history")
        : item.finding?.status === "resolved" ? row("resolved", "finding_resolved", "none")
        : !item.expectedSourceCount || item.sourceCount !== item.expectedSourceCount ? row("blocked", "sources_unavailable", "review_finding")
        : !automatic ? row("blocked", "no_automatic_plan", "review_finding")
        : row("waiting", snapshot.enabled ? "awaiting_reconciliation" : "automation_disabled", snapshot.enabled ? "wait" : "enable_automation"));
    }
    return { ...base, tasks };
  });
  return { observedAt: snapshot.observedAt, enabled: snapshot.enabled, hasMore: snapshot.hasMore, nextCursor: snapshot.nextCursor, items };
}
function projectChain({ marker, job, record }, item, at, enabled, row) {
  const checked = validateRemediationChain({ jobId: job?.id, payload: job?.payload, chain: marker });
  if (!checked.ok || job.type !== "wiki-lint-remediation" || marker.entryId !== item.entryId
    || marker.findingId !== item.findingId || marker.businessTaskId !== item.businessTaskId) return row("blocked", "history_required", "inspect_history");
  const detail = { jobId: job.id, targetField: marker.targetField, attempt: marker.attempt, retryLimit: marker.retryLimit,
    retryDeadline: marker.retryDeadline, error: job.error || "", currentInputVerified: false };
  const state = (status, reason, nextAction, extra = {}) => row(status, reason, nextAction, { ...detail, ...extra });
  if (job.status === "cancelled") return state("cancelled", "cancelled", "review_finding");
  if (job.status === "running") return checked.deadline <= at || Date.parse(job.leaseExpiresAt) <= at || !Number.isFinite(Date.parse(job.leaseExpiresAt))
    ? state("recovering", "lease_or_deadline_expired", "wait_recovery") : state("running", "", "wait");
  if (job.status === "queued") return checked.deadline <= at ? state("blocked", "deadline_exceeded", "review_finding")
    : checked.notBefore > at ? state("waiting", "retry_delay", "wait", { nextRunAt: new Date(checked.notBefore).toISOString() })
      : state("queued", "awaiting_worker", "wait");
  if (job.status === "completed") {
    if (!record?.inputRevision || typeof record.outcome?.ok !== "boolean") return state("blocked", "completed_record_missing", "inspect_history");
    if (!record.outcome.ok) return state("blocked", "inconsistent_result", "inspect_history");
    if (item.finding?.status === "resolved") return state("resolved", "finding_resolved", "none");
    if (item.finding?.detail?.semanticReviewStatus === "remaining") return state("saved", "finding_remaining", "inspect_result");
    if (item.finding?.detail?.semanticReviewStatus === "insufficient_evidence") return state("saved", "reaudit_evidence_insufficient", "inspect_result");
    if (record.outcome.reviewRequired) return state("blocked", "review_required", "review_finding");
    if (record.outcome.requiresReaudit) return state("saved", "reaudit_required", "inspect_result");
    return state("completed", "saved_result_only", "inspect_result");
  }
  if (job.status === "failed") {
    if (item.finding?.status !== "open") return state("failed", "finding_not_open", "inspect_result");
    if (!isAutomaticFinding(item.finding, marker.targetField)) return state("blocked", "no_automatic_plan", "inspect_result");
    const reason = remediationRetryBlockReason({ ...job, result: { code: job.code, error: job.error } }, marker, at);
    if (reason) return state("blocked", reason,
      reason === "retry_exhausted" ? "review_finding" : reason === "non_retryable_result" ? "inspect_result" : "inspect_budget");
    return state("failed", enabled ? "awaiting_reconciliation" : "automation_disabled", enabled ? "wait" : "enable_automation");
  }
  return state("blocked", "unknown_job_state", "inspect_history");
}
function isAutomaticFinding(finding, targetField) {
  return planLintRemediations([finding], { limit: 16, ignoreRetryPolicy: true })
    .some(plan => ["web_research", "existing_sources"].includes(plan.strategy) && (!targetField || plan.targetField === targetField));
}
module.exports = { presentRemediationStatus };
