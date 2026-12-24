"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { presentRemediationStatus } = require("../quality/wiki-lint-remediation-status.js");
const { decideRemediationQueueAction } = require("../quality/wiki-lint-remediation-queue-policy.js");
const at = "2026-09-29T00:00:00.000Z";
function fixture() {
  const finding = { id: "f", targetId: "e", targetType: "entry", category: "citation_missing", status: "open" };
  const job = decideRemediationQueueAction({ entryId: "e", finding, targetField: "citations", businessTaskId: "b", inputRevision: "a".repeat(64), at }).job;
  const marker = { version: 1, ...job.payload, startedAt: at, rootJobId: job.id, headJobId: job.id };
  return { findingId: "f", entryId: "e", finding, projectionValid: true, bindingCount: 1, businessTaskId: "b",
    expectedSourceCount: 1, sourceCount: 1, chains: [{ marker, job }] };
}
const show = item => presentRemediationStatus({ observedAt: at, enabled: true, items: [item], hasMore: false, nextCursor: "" }).items[0].tasks[0];
test("repair status validates chain identity and distinguishes missing sources or legacy history from waiting", () => {
  const item = fixture(); assert.equal(show(item).status, "queued");
  assert.equal(show({ ...item, chains: [] }).reason, "awaiting_reconciliation");
  assert.equal(show({ ...item, chains: [], sourceCount: 0 }).reason, "sources_unavailable");
  assert.equal(show({ ...item, chains: [], hasHistory: true }).reason, "history_required");
  item.chains[0].marker.businessTaskId = "other";
  assert.equal(show(item).reason, "history_required");
  assert.throws(() => presentRemediationStatus({ items: [] }), /unavailable/);
});
test("repair status never equates saved patches or exhausted attempts with a resolved finding", () => {
  const item = fixture(), chain = item.chains[0];
  chain.job.status = "completed";
  assert.equal(show(item).reason, "completed_record_missing");
  chain.record = { inputRevision: "saved", outcome: { ok: true, applied: true, requiresReaudit: true } };
  assert.equal(show(item).status, "saved"); assert.equal(show(item).reason, "reaudit_required");
  assert.equal(show(item).currentInputVerified, false);
  chain.job.status = "failed"; chain.job.code = "MODEL_BUDGET_EXHAUSTED"; chain.job.error = "budget";
  assert.equal(show(item).nextAction, "inspect_budget"); assert.equal(show(item).error, "budget");
  chain.marker.retryLimit = chain.job.payload.retryLimit = 1;
  assert.equal(show(item).reason, "retry_exhausted");
  item.finding.status = "resolved";
  assert.equal(show(item).reason, "finding_not_open");
});
test("empty patch is visible as a non-retryable result", () => {
  const item = fixture(), chain = item.chains[0];
  chain.job.status = "failed";
  chain.job.code = "REMEDIATION_PATCH_REJECTED";
  chain.job.error = "empty-patch";
  assert.equal(show(item).reason, "non_retryable_result");
  assert.equal(show(item).nextAction, "inspect_result");
});
test("repair lease expiry and cancellation are visible without suggesting automatic reexecution", () => {
  const item = fixture(), job = item.chains[0].job;
  job.status = "running"; job.leaseExpiresAt = "2026-09-28T00:00:00Z";
  assert.equal(show(item).status, "recovering");
  job.status = "cancelled";
  assert.equal(show(item).status, "cancelled"); assert.notEqual(show(item).nextAction, "wait");
});

test("durable semantic review supersedes the repair's historical awaiting-review outcome", () => {
  const item = fixture(); item.chains[0].job.status = "completed";
  item.chains[0].record = { inputRevision: "saved", outcome: { ok: true, requiresReaudit: true } };
  item.finding.status = "resolved";
  assert.equal(show(item).status, "resolved");
  item.finding.status = "open"; item.finding.detail = { semanticReviewStatus: "remaining" };
  assert.equal(show(item).reason, "finding_remaining");
  item.finding.detail.semanticReviewStatus = "insufficient_evidence";
  assert.equal(show(item).reason, "reaudit_evidence_insufficient");
  assert.equal(show(item).currentInputVerified, false);
});
