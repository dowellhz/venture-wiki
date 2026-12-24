"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersistedJobWorkerService
} = require("../workflow-runtime/persisted-job-worker-service.js");
const { DEFAULT_JOB_LEASE_MS } = require("../storage/jobs/job-lease-policy.js");

test("persisted job worker claims only its owned types and shuts down gracefully", async () => {
  const calls = [];
  let scheduled = null;
  const lifecycle = {
    activeCount: () => 0,
    cleanup: async (options) => calls.push(["cleanup", options]),
    resume: async (_factory, options) => { calls.push(["resume", options]); return { resumed: ["job_1"] }; },
    markForResume: async (reason) => calls.push(["mark", reason])
  };
  const worker = createPersistedJobWorkerService({
    lifecycle,
    jobTypes: ["weekly-financing-email-delivery"],
    createRunner: () => async () => ({ ok: true }),
    logger: { info: () => {}, error: () => {} },
    setTimer: (handler) => { scheduled = handler; return 7; },
    clearTimer: (id) => calls.push(["clear", id]),
    closeResources: async () => calls.push(["close"]),
    exit: (code) => calls.push(["exit", code])
  });

  await worker.start();
  assert.equal(typeof scheduled, "function");
  assert.ok(calls[0][1].staleRunningMs > DEFAULT_JOB_LEASE_MS);
  assert.ok(calls[1][1].staleRunningMs > DEFAULT_JOB_LEASE_MS);
  assert.deepEqual(calls[1][1].types, ["weekly-financing-email-delivery"]);
  await worker.shutdown("SIGTERM");
  assert.deepEqual(calls.slice(-4), [["clear", 7], ["mark", "SIGTERM"], ["close"], ["exit", 0]]);
});
