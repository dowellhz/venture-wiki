"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createJobManager } = require("../storage/jobs/job-manager.js");

test("persisted jobs retry failed execution only when explicitly requested and within the bound", async () => {
  let state = { jobs: [failedJob()] };
  const manager = createJobManager({
    id: () => "job_retry",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => { state = JSON.parse(JSON.stringify(next)); }
  });

  const retried = await manager.enqueuePersistedJob("job_retry", {
    type: "industry-research-draft-reaudit",
    payload: { draftId: "draft_1" },
    retryFailed: true,
    maxFailedRetries: 1
  });

  assert.equal(retried.retried, true);
  assert.equal(retried.retryAttempt, 1);
  assert.equal(state.jobs[0].status, "queued");
  assert.equal(state.jobs[0].payload._queueFailedRetryAttempt, 1);

  state.jobs[0] = { ...state.jobs[0], status: "failed", error: "failed again" };
  const exhausted = await manager.enqueuePersistedJob("job_retry", {
    type: "industry-research-draft-reaudit",
    payload: { draftId: "draft_1" },
    retryFailed: true,
    maxFailedRetries: 1
  });

  assert.equal(exhausted.duplicate, true);
  assert.equal(exhausted.retryExhausted, true);
  assert.equal(state.jobs[0].status, "failed");
});

test("failed jobs remain terminal without an explicit retry policy", async () => {
  let state = { jobs: [failedJob()] };
  const manager = createJobManager({
    id: () => "job_retry",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => { state = JSON.parse(JSON.stringify(next)); }
  });

  const result = await manager.enqueuePersistedJob("job_retry", {
    type: "industry-research-draft-reaudit",
    payload: { draftId: "draft_1" }
  });

  assert.equal(result.duplicate, true);
  assert.equal(result.status, "failed");
  assert.equal(state.jobs[0].status, "failed");
});

function failedJob() {
  return {
    id: "job_retry",
    type: "industry-research-draft-reaudit",
    status: "failed",
    payload: { draftId: "draft_1" },
    error: "dependency unavailable",
    version: 1,
    updatedAt: "2026-08-02T00:00:00.000Z"
  };
}
