"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decideFactAuditQueueAction } = require("../quality/wiki-lint-fact-audit-queue-policy.js");
const input = { entryId: "e", businessTaskId: "original", inputRevision: "v1", at: "2026-09-29T00:00:00.000Z" };
test("fact audit retries preserve frozen limits, deadlines and only the reusable audit checkpoint", () => {
  const root = decideFactAuditQueueAction(input).job;
  const previousJob = { ...root, status: "failed", checkpoint: { wikiLintFactReview: { artifact: "saved" }, unrelated: "discard" } };
  const next = decideFactAuditQueueAction({ ...input, inputRevision: "v2", at: "2026-09-29T01:00:00.000Z", previousJob }).job;
  assert.equal(next.payload.attempt, 2);
  assert.equal(next.payload.retryDeadline, root.payload.retryDeadline);
  assert.equal(next.payload.retryLimit, 3);
  assert.equal(next.payload.retryOfJobId, root.id);
  assert.deepEqual(next.checkpoint, { wikiLintFactReview: { artifact: "saved" } });
  assert.equal(next.payload.inputRevision, "v2");
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob: { ...next, status: "failed", payload: { ...next.payload, attempt: 3 } } }).allowed, false);
  assert.equal(decideFactAuditQueueAction({ ...input, at: "2026-09-30T00:00:00.000Z", previousJob }).allowed, false);
});
test("pending and unchanged completed audits deduplicate; changed inputs consume another existing attempt", () => {
  const root = decideFactAuditQueueAction(input).job;
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob: root }).duplicate, true);
  const completed = { ...root, status: "completed", result: { record: { inputRevision: "v1", reviewDesignVersion: "wiki-lint-fact-review-v4" } } };
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob: completed }).reason, "completed");
  assert.equal(decideFactAuditQueueAction({ ...input, inputRevision: "v2", previousJob: completed }).job.payload.attempt, 2);
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob: { ...root, status: "cancelled" } }).allowed, false);
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob: { ...root, status: "failed", result: { code: "MODEL_BUDGET_EXHAUSTED" } } }).allowed, false);
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob: { ...root, status: "failed", payload: { ...root.payload, retryLimit: undefined } } }).ok, false);
});


for (const oldVersion of ["wiki-lint-fact-review-v1", "wiki-lint-fact-review-v2", "wiki-lint-fact-review-v3"]) test(`${oldVersion} audit requires a bounded attempt without replenishing the original chain`, () => {
  const root = decideFactAuditQueueAction(input).job;
  const previousJob = { ...root, status: "completed", result: { record: { inputRevision: "v1", reviewDesignVersion: oldVersion } } };
  const next = decideFactAuditQueueAction({ ...input, previousJob }).job;
  assert.equal(next.payload.attempt, 2);
  assert.equal(next.payload.retryDeadline, root.payload.retryDeadline);
  assert.equal(next.payload.businessTaskId, root.payload.businessTaskId);
  assert.equal(decideFactAuditQueueAction({ ...input, previousJob: { ...previousJob, payload: { ...root.payload, attempt: 3 } } }).reason, "retry_exhausted");
});
