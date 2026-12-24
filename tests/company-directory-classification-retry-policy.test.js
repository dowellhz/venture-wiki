"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decideClassificationRetry } = require("../company/company-directory-classification-retry-policy.js");

test("classification continuation freezes limits and copies only confirmed classification checkpoint", () => {
  const parent = { id: "parent", payload: { entryId: "entry", attempt: 1, retryLimit: 2 }, checkpoint: {
    companyDirectoryClassification: { taskId: "business", completedStages: ["classified"] },
    unrelated: { secret: "not part of this retry" }, "radar-model-budget-v1": { remaining: 100 }
  } };
  const decision = decideClassificationRetry(parent, "2026-09-29T00:00:00Z", { maxAttempts: 999 });
  assert.equal(decision.allowed, true);
  assert.equal(decision.job.payload.retryLimit, 2);
  assert.equal(decision.job.payload.attempt, 2);
  assert.equal(decision.job.payload.notBefore, "2026-09-29T00:05:00.000Z");
  assert.deepEqual(Object.keys(decision.job.checkpoint), ["companyDirectoryClassification"]);
  assert.equal(decideClassificationRetry(decision.job, "2026-09-29T00:05:00Z", { maxAttempts: 999 }).allowed, false);
  assert.equal(decideClassificationRetry(parent, "2026-09-29T00:00:00Z").job.id, decision.job.id);
  decision.job.checkpoint.companyDirectoryClassification.taskId = "modified";
  assert.equal(parent.checkpoint.companyDirectoryClassification.taskId, "business");
});

test("legacy classification history is capped conservatively and malformed counters fail closed", () => {
  assert.equal(decideClassificationRetry({ id: "p", payload: { attempt: 3 } }, "2026-09-29", { maxAttempts: 999 }).allowed, false);
  for (const payload of [{ attempt: -1 }, { attempt: "1" }, { attempt: 1, retryLimit: 0 }]) {
    assert.equal(decideClassificationRetry({ id: "p", payload }, "2026-09-29").code, "CLASSIFICATION_RETRY_HISTORY_INVALID");
  }
});

test("classification retry deadline survives new jobs and refuses expired or invalid history", () => {
  const parent = { id: "parent", startedAt: "2026-09-28T12:00:00Z", payload: { attempt: 1 } };
  const next = decideClassificationRetry(parent, "2026-09-29T00:00:00Z").job;
  assert.equal(next.payload.retryDeadline, "2026-09-29T12:00:00.000Z");
  assert.equal(decideClassificationRetry(next, "2026-09-29T11:59:00Z").reason, "retry_deadline_exhausted");
  assert.equal(decideClassificationRetry({ ...parent, startedAt: "invalid" }, "2026-09-29").ok, false);
  assert.equal(decideClassificationRetry({ ...parent, payload: { attempt: 1, retryDeadline: "invalid" } }, "2026-09-29").ok, false);
});
