"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decideScanRetry } = require("../radar-company/financing-radar-scan-retry-policy.js");
const at = "2026-09-28T00:00:00.000Z";
const job = { checkpoint: { scanExecution: { version: 1, attempts: 1, startedAt: at } } };
const failure = { code: "RADAR_SCAN_PARTIAL", error: "temporary source error",
  result: { failures: [{ stage: "rss", code: "RADAR_SCAN_SOURCE_FAILED" }] } };
test("transient scan failures wait five minutes without consuming the next execution", () => {
  const result = decideScanRetry(job, at, failure);
  assert.equal(result.allowed, true);
  assert.equal(result.retry.nextAttemptAt, "2026-09-28T00:05:00.000Z");
  assert.equal(result.retry.history[0].attempt, 1);
  assert.equal(job.checkpoint.scanExecution.attempts, 1);
});
test("budget exhaustion, unsupported partial providers and uncertain writes never trigger automatic replay", () => {
  for (const code of ["MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED", "SEARCH_PROVIDER_FAILED", "RADAR_SCAN_ARTIFACT_CONFLICT"]) {
    assert.equal(decideScanRetry(job, at, { ...failure, result: { failures: [{ stage: "search", code }] } }).allowed, false);
  }
  assert.equal(decideScanRetry(job, at, { code: "RADAR_SCAN_FINALIZE_UNCONFIRMED" }).allowed, false);
  assert.equal(decideScanRetry(job, at, { code: "RADAR_SCAN_BUSY" }).allowed, true);
});
test("scan retry stops at cumulative execution and time limits and rejects unknown history", () => {
  for (const value of [{}, { checkpoint: { scanExecution: { version: 1, attempts: 3, startedAt: at } } },
    { checkpoint: { scanExecution: { version: 1, attempts: 1, startedAt: "2026-09-21T00:02:00Z" } } }]) {
    assert.equal(decideScanRetry(value, at, failure).allowed, false);
  }
  assert.equal(decideScanRetry(job, "invalid", failure).allowed, false);
});

test("temporary budget reads wait within existing bounds, exhaustion and unknown availability do not", () => {
  assert.equal(decideScanRetry(job, at, { code: "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE" }).allowed, true);
  for (const code of ["RADAR_MODEL_BUDGET_UNAVAILABLE", "MODEL_BUDGET_EXHAUSTED", "RADAR_MODEL_BUDGET_CONFLICT",
    "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", "JOB_EXECUTION_LEASE_LOST"]) {
    assert.equal(decideScanRetry(job, at, { code }).allowed, false);
  }
  const exhausted = { checkpoint: { scanExecution: { ...job.checkpoint.scanExecution, attempts: 3 } } };
  assert.equal(decideScanRetry(exhausted, at, { code: "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE" }).allowed, false);
});

test("partial query recovery requires capability and a structured temporary provider error", () => {
  assert.equal(decideScanRetry(job, at, { ...failure, result: { failures: [
    { stage: "search", channel: "configured", code: "ETIMEDOUT" }
  ] } }).allowed, false);
  for (const code of ["SEARCH_PROVIDER_FAILED", "SEARCH_PROVIDER_PAGE_FAILED", "SEARCH_PAGE_ACQUISITION_FAILED"]) {
    for (const statusCode of [403, 429, 500, 503]) {
      const result = { failures: [{ stage: "search", code, statusCode, resumable: true }] };
      assert.equal(decideScanRetry(job, at, { ...failure, result }).allowed, statusCode !== 403);
      delete result.failures[0].resumable;
      assert.equal(decideScanRetry(job, at, { ...failure, result }).allowed, false);
    }
  }
  assert.equal(decideScanRetry(job, at, { ...failure, result: { failures: [
    { stage: "search", code: "SEARCH_PROVIDER_PAGE_FAILED", causeCode: "ETIMEDOUT", resumable: true },
    { stage: "search", code: "MODEL_BUDGET_EXHAUSTED", resumable: true }
  ] } }).allowed, false);
});
