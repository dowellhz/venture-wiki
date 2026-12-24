"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { presentFactAuditStatus } = require("../quality/wiki-lint-fact-audit-status.js");
const item = () => ({ entryId: "e", title: "公司", bindingCount: 1, businessTaskId: "b", expectedSourceCount: 1, sourceCount: 1,
  marker: { version: 1, entryId: "e", businessTaskId: "b", headJobId: "j" },
  job: { id: "j", type: "wiki-lint-fact-audit", entryId: "e", businessTaskId: "b", status: "queued", attempt: 1, retryLimit: 3, retryDeadline: "2026-09-30T00:00:00Z" } });
const present = value => presentFactAuditStatus({ observedAt: "2026-09-29T00:00:00Z", items: [value], hasMore: false, nextCursor: "" }).items[0];
test("fact audit status distinguishes scheduling, delay, active work, expiry, failure and cancellation", () => {
  const base = item();
  for (const [patch, status] of [[{}, "queued"], [{ notBefore: "2026-09-29T01:00:00Z" }, "waiting"],
    [{ status: "running", leaseExpiresAt: "2026-09-29T01:00:00Z" }, "running"],
    [{ status: "running", leaseExpiresAt: "2026-09-28T00:00:00Z" }, "recovering"],
    [{ status: "failed", code: "BUDGET_EXHAUSTED", error: "quota" }, "failed"], [{ status: "cancelled" }, "cancelled"],
    [{ retryDeadline: "2026-09-28T00:00:00Z" }, "blocked"]]) {
    assert.equal(present({ ...base, job: { ...base.job, ...patch } }).status, status);
  }
  assert.equal(present({ ...base, marker: null, job: null }).status, "not_scheduled");
});
test("missing history, ambiguous identity or absent completion evidence never looks like successful audit", () => {
  const base = item();
  for (const value of [{ ...base, marker: null, hasHistory: true }, { ...base, marker: null, sourceCount: 0 },
    { ...base, bindingCount: 2 }, { ...base, job: null }, { ...base, job: { ...base.job, type: "forged" } },
    { ...base, job: { ...base.job, status: "completed" } }]) assert.equal(present(value).status, "blocked");
  const completed = present({ ...base, job: { ...base.job, status: "completed" }, reviewedInputRevision: "old-body", reviewDesignVersion: "wiki-lint-fact-review-v4" });
  assert.equal(completed.status, "completed");
  assert.equal(completed.currentInputVerified, false);
  assert.equal(completed.reason, "submitted_input_only");
  assert.throws(() => presentFactAuditStatus({}), /unavailable/);
});

test("retained audit evidence remains visible after its terminal job is cleaned up", () => {
  const base = item();
  const completed = present({ ...base, job: null, hasHistory: true,
    retainedRecord: { jobId: "j", inputRevision: "retained", reviewDesignVersion: "wiki-lint-fact-review-v4" },
    reviewedInputRevision: "retained" });
  assert.equal(completed.status, "completed");
  assert.equal(completed.reason, "retained_result");
  assert.equal(completed.jobId, "j");
  assert.equal(completed.currentInputVerified, false);
  const retired = present({ ...base, job: null, hasHistory: true });
  assert.equal(retired.status, "blocked");
  assert.equal(retired.reason, "history_retired");
});


test("legacy audit scope is visibly pending or blocked and cannot count as current review completion", () => {
  const base = item();
  const legacy = { ...base, reviewedInputRevision: "old-body", job: { ...base.job, status: "completed" } };
  assert.equal(present(legacy).status, "waiting");
  assert.equal(present(legacy).reason, "review_design_changed");
  assert.equal(present({ ...legacy, job: { ...legacy.job, attempt: 3 } }).status, "blocked");
});
