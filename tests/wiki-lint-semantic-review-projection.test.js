"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { projectSemanticFindingReviews, semanticScopeRevision } = require("../quality/wiki-lint-semantic-review-projection.js");
const { decideFactAuditQueueAction } = require("../quality/wiki-lint-fact-audit-queue-policy.js");
const { FACT_REVIEW_DESIGN_VERSION } = require("../quality/wiki-lint-fact-review-contract.js");
const original = { id: "f", status: "open", category: "stale_claim", detail: { remediationApplied: { executionId: "repair", requiresReaudit: true } } };
const meta = { jobId: "audit", inputRevision: "body", at: "2026-09-29T00:00:00.000Z" };
test("semantic outcomes retain evidence and separate remaining defects from uncertain evidence", () => {
  for (const status of ["resolved", "remaining", "insufficient_evidence"]) {
    const result = projectSemanticFindingReviews([original], [{ findingId: "f", status, reason: "evidence", evidence: [] }], meta)[0];
    assert.equal(result.status, status === "resolved" ? "resolved" : "open");
    assert.equal(result.detail.remediationApplied.requiresReaudit, status === "insufficient_evidence");
    assert.equal(result.detail.remediationApplied.executionId, "repair");
    assert.equal(result.detail.semanticReview.jobId, "audit");
    assert.equal(original.status, "open");
    assert.equal(original.detail.semanticReview, undefined);
  }
  assert.throws(() => projectSemanticFindingReviews([{ ...original, status: "wontfix" }], [{ findingId: "f" }], meta), /状态不匹配/);
});
test("audit queue deduplicates its own finding updates but new pending scope consumes original bounded retry", () => {
  const input = { entryId: "e", businessTaskId: "b", inputRevision: "body", at: meta.at };
  const root = decideFactAuditQueueAction(input).job;
  const projected = projectSemanticFindingReviews([original], [{ findingId: "f", status: "insufficient_evidence" }], meta);
  const revision = semanticScopeRevision(projected);
  const previousJob = { ...root, status: "completed", result: { record: { inputRevision: "body", reviewDesignVersion: FACT_REVIEW_DESIGN_VERSION, semanticRevision: revision } } };
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob, semanticRevision: revision }).reason, "completed");
  const next = decideFactAuditQueueAction({ ...input, previousJob, semanticRevision: semanticScopeRevision([...projected, { id: "new" }]) }).job;
  assert.equal(next.payload.attempt, 2);
  assert.equal(next.payload.retryDeadline, root.payload.retryDeadline);
  assert.equal(next.payload.businessTaskId, root.payload.businessTaskId);
});
