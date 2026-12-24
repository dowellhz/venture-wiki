"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersistedJobEnqueueService
} = require("../storage/jobs/persisted-job-enqueue-service.js");

test("persisted job enqueue service requeues failed jobs only within the explicit retry bound", async () => {
  let persisted = failedJob();
  const writes = [];
  const { enqueuePersistedJob } = createService({
    findPersistedJob: async () => persisted,
    persistJob: async (job, patch) => {
      writes.push({ job, patch });
      persisted = { ...job, ...patch, version: 2 };
      return persisted;
    }
  });

  const retried = await enqueuePersistedJob("job_retry", {
    type: "industry-research-draft-reaudit",
    payload: { draftId: "draft_1" },
    retryFailed: true,
    maxFailedRetries: 1
  });

  assert.equal(retried.retried, true);
  assert.equal(retried.retryAttempt, 1);
  assert.equal(writes[0].patch.allowFailedRetry, true);
  assert.equal(writes[0].job.payload._queueFailedRetryAttempt, 1);
  assert.deepEqual(writes[0].job.checkpoint, {
    openDeepResearch: { threadId: "thread_retry", runId: "run_retry" }
  });

  persisted = { ...persisted, status: "failed" };
  const exhausted = await enqueuePersistedJob("job_retry", {
    retryFailed: true,
    maxFailedRetries: 1
  });

  assert.equal(exhausted.duplicate, true);
  assert.equal(exhausted.retryExhausted, true);
  assert.equal(writes.length, 1);
});

test("persisted job enqueue service preserves terminal jobs without retry authorization", async () => {
  const { enqueuePersistedJob } = createService({
    findPersistedJob: async () => ({ ...failedJob(), status: "completed" }),
    persistJob: async () => assert.fail("terminal duplicate must not be rewritten")
  });

  const result = await enqueuePersistedJob("job_terminal");

  assert.equal(result.duplicate, true);
  assert.equal(result.status, "completed");
});

function createService(overrides = {}) {
  return createPersistedJobEnqueueService({
    id: () => "job_generated",
    activeJobs: new Map(),
    completedJobs: new Map(),
    cleanupCompletedJobs: () => {},
    findPersistedJob: async () => null,
    persistJob: async (job) => ({ ...job, status: "queued" }),
    sanitizeProgressEvent: (event) => event,
    ...overrides
  });
}

function failedJob() {
  return {
    id: "job_retry",
    type: "industry-research-draft-reaudit",
    status: "failed",
    payload: { draftId: "draft_1" },
    checkpoint: {
      openDeepResearch: { threadId: "thread_retry", runId: "run_retry" }
    },
    version: 1
  };
}
