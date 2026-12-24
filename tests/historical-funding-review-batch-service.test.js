"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createStateJobStore } = require("../storage/jobs/job-store.js");
const {
  createHistoricalFundingReviewBatchService
} = require("../us-company/funding/historical-funding-review-batch-service.js");

function createMemoryJobStore() {
  let state = { jobs: [] };
  const store = createStateJobStore({
    readState: async () => structuredClone(state),
    writeState: async (next) => { state = structuredClone(next); }
  });
  return { store, readState: () => structuredClone(state) };
}

test("historical funding batch persists stage checkpoints and caches completion", async () => {
  const memory = createMemoryJobStore();
  let calls = 0;
  const reviewCompany = async (company, context) => {
    calls += 1;
    await context.onStageCheckpoint({
      stage: "evidence_prepared",
      evidenceRevision: `evidence:${company.id}`
    });
    await context.onStageCheckpoint({
      stage: "model_review_completed",
      modelReview: { evidenceRevision: `evidence:${company.id}`, reviews: [] }
    });
    return { id: company.id, ok: true, written: false, decisions: { accept: 1 } };
  };
  const service = createHistoricalFundingReviewBatchService({
    store: memory.store,
    reviewCompany,
    createLeaseId: () => "lease_test"
  });
  const input = {
    companies: [{ id: "one", title: "One", updatedAt: "2026-08-17T00:00:00.000Z" }],
    options: { execute: false, maxBatchMs: 1000, maxCompanyMs: 1000, maxCompanyAttempts: 2 },
    modelRevision: "deepseek:test"
  };
  const first = await service.run(input);
  assert.equal(first.ok, true);
  assert.equal(first.completed, 1);
  assert.equal(calls, 1);
  const job = memory.readState().jobs[0];
  assert.equal(job.status, "completed");
  assert.deepEqual(job.checkpoint.completedCompanyIds, ["one"]);
  assert.deepEqual(job.checkpoint.companyCheckpointsById.one.modelReview.reviews, []);

  const cached = await service.run(input);
  assert.equal(cached.ok, true);
  assert.equal(cached.cached, true);
  assert.equal(calls, 1);
});

test("historical funding batch resumes a failed company without repeating completed AI work", async () => {
  const memory = createMemoryJobStore();
  let calls = 0;
  let modelRuns = 0;
  const reviewCompany = async (company, context) => {
    calls += 1;
    if (!context.resumeCheckpoint?.modelReview) {
      modelRuns += 1;
      await context.onStageCheckpoint({
        stage: "model_review_completed",
        modelReview: { evidenceRevision: "evidence:one", reviews: [{ decision: "accept" }] }
      });
    }
    if (calls === 1) return { id: company.id, ok: false, written: false, error: "temporary write failure" };
    assert.deepEqual(context.resumeCheckpoint.modelReview.reviews, [{ decision: "accept" }]);
    return { id: company.id, ok: true, written: true, decisions: { accept: 1 } };
  };
  const service = createHistoricalFundingReviewBatchService({
    store: memory.store,
    reviewCompany,
    createLeaseId: () => "lease_retry"
  });
  const input = {
    companies: [{ id: "one", title: "One", updatedAt: "2026-08-17T00:00:00.000Z" }],
    options: { execute: true, expectedCommit: "a".repeat(40), maxBatchMs: 1000, maxCompanyMs: 1000, maxCompanyAttempts: 2 },
    modelRevision: "deepseek:test"
  };
  const first = await service.run(input);
  assert.equal(first.ok, false);
  assert.equal(first.retryable, 1);
  assert.equal(memory.readState().jobs[0].status, "failed");

  const resumed = await service.run(input);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.checkpointRestored, true);
  assert.equal(calls, 2);
  assert.equal(modelRuns, 1);
});

test("historical funding batch aborts a slow company before late writes", async () => {
  const memory = createMemoryJobStore();
  let wrote = false;
  const reviewCompany = async (company, context) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    context.signal.throwIfAborted();
    wrote = true;
    return { id: company.id, ok: true, written: true };
  };
  const service = createHistoricalFundingReviewBatchService({
    store: memory.store,
    reviewCompany,
    createLeaseId: () => "lease_timeout"
  });
  const result = await service.run({
    companies: [{ id: "slow", title: "Slow" }],
    options: { maxBatchMs: 100, maxCompanyMs: 5, maxCompanyAttempts: 1 },
    modelRevision: "deepseek:test"
  });
  assert.equal(result.ok, false);
  assert.match(result.results[0].error, /时间预算/);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(wrote, false);
  assert.equal(memory.readState().jobs[0].checkpoint.failureReason, "company_retry_budget_exhausted");
});

test("historical funding batch reports an active lease conflict", async () => {
  const service = createHistoricalFundingReviewBatchService({
    store: {
      findJob: async () => null,
      upsertJob: async (job) => ({ ...job, version: 0 }),
      claimJob: async () => null,
      finalizeJob: async () => null
    },
    reviewCompany: async () => ({ ok: true }),
    createLeaseId: () => "lease_conflict"
  });
  const result = await service.run({ companies: [{ id: "one" }] });
  assert.equal(result.ok, false);
  assert.match(result.error, /另一个进程/);
});
