"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { stopIfExecutionOwnershipLost } = require("../storage/jobs/job-execution-ownership.js");
const { createJobContext } = require("../storage/jobs/job-context.js");

function job() {
  return { leaseId: "old", leaseExpiresAt: "2030-01-01T00:00:00Z", controller: new AbortController() };
}
test("ownership loss aborts once and cannot be undone by later writes", () => {
  const running = job();
  const error = stopIfExecutionOwnershipLost(running, { conflict: true, leaseId: "new", status: "running" }, 100);
  assert.equal(error.code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(running.controller.signal.aborted, true);
  assert.equal(stopIfExecutionOwnershipLost(running, { conflict: false }, 100), error);
});
test("same owner version contention does not abort but expired ownership does", () => {
  const running = job();
  assert.equal(stopIfExecutionOwnershipLost(running, { conflict: true, leaseId: "old", status: "running", leaseExpiresAt: running.leaseExpiresAt }, 100), null);
  assert.equal(running.controller.signal.aborted, false);
  assert.equal(stopIfExecutionOwnershipLost(running, null, Date.parse("2031-01-01")).code, "JOB_EXECUTION_LEASE_LOST");
});
test("checkpoint conflict stops continuation without adopting the unconfirmed checkpoint", async () => {
  const running = job();
  const context = createJobContext({
    jobId: "job", job: running, controller: running.controller,
    mergeCheckpoint: (previous, patch) => ({ ...previous, ...patch }),
    persistJob: async () => ({ conflict: true, leaseId: "new", status: "running" }),
    retainProgressEvents: events => events, sanitizeProgressEvent: event => event
  });
  await assert.rejects(context.checkpoint({ draftId: "saved" }), { code: "JOB_EXECUTION_LEASE_LOST" });
  assert.equal(context.signal.aborted, true);
  assert.equal(context.checkpointData, null);
  assert.equal(running.checkpoint, undefined);
  assert.equal(context.executionLease.leaseId, "old");
});

test("status reads use the persisted owner while an obsolete task is still draining", async () => {
  const { createJobStatusService } = require("../storage/jobs/job-status-service.js");
  const old = { ...job(), id: "job", status: "running", progress: { message: "old" } };
  stopIfExecutionOwnershipLost(old, { conflict: true, leaseId: "new" });
  const authoritative = { id: "job", status: "running", leaseId: "new", progress: { message: "new owner" } };
  const identity = value => value;
  const service = createJobStatusService({
    activeJobs: new Map([["job", old]]), completedJobs: new Map(), cleanupCompletedJobs() {},
    findJob: async () => authoritative, readJobs: async () => [authoritative],
    hydratePersistedJobResult: async value => value,
    retainProgressEvents: identity, sanitizeJobError: identity, sanitizeJobPayloadForStatus: identity,
    sanitizeJobResult: identity, sanitizeProgressEvent: identity, shouldResumeJob: () => false
  });
  const status = await service.getJobStatus({ jobId: "job" });
  assert.equal(status.leaseId, "new");
  assert.equal(status.persisted, true);
  const summary = await service.getJobStatus();
  assert.equal(summary.activeJobs.length, 1);
  assert.equal(summary.activeJobs[0].progress.message, "new owner");
});
