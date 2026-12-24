"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createOperationRunCommandService
} = require("../operations/operation-run-command-service.js");

test("operation command delegates job cancellation with trusted actor context", async () => {
  const calls = [];
  const service = createOperationRunCommandService({
    readJobStatus: async () => ({
      ok: true,
      status: "running",
      persisted: false
    }),
    cancelJob: async (payload) => {
      calls.push(payload);
      return { ok: true, cancelled: true };
    }
  });

  const result = await service.cancelRun("job:job_1", { actor: "admin" });

  assert.equal(result.ok, true);
  assert.equal(result.operationId, "job:job_1");
  assert.equal(result.state, "cancel_requested");
  assert.deepEqual(calls, [{ jobId: "job_1", actor: "admin" }]);
});

test("operation command rejects unsupported sources and contains job failures", async () => {
  const service = createOperationRunCommandService({
    readJobStatus: async () => ({
      ok: true,
      status: "running",
      persisted: false
    }),
    cancelJob: async () => ({ ok: false, error: "任务不存在或已结束" })
  });

  const unsupported = await service.cancelRun("wiki_lint:lint_1");
  const missing = await service.cancelRun("job:job_missing");

  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.statusCode, 400);
  assert.equal(missing.ok, false);
  assert.equal(missing.statusCode, 409);
  assert.match(missing.error, /不存在/);
});

test("operation command reports unavailable cancellation service", async () => {
  const result = await createOperationRunCommandService()
    .cancelRun("job:job_1");

  assert.equal(result.ok, false);
  assert.equal(result.statusCode, 503);
});

test("operation command rejects persisted-only and non-running jobs before cancellation", async () => {
  const cancelled = [];
  let status = {
    ok: true,
    status: "running",
    persisted: true
  };
  const service = createOperationRunCommandService({
    readJobStatus: async () => status,
    cancelJob: async (payload) => {
      cancelled.push(payload);
      return { ok: true, cancelled: true };
    }
  });

  const detached = await service.cancelRun("job:job_1");
  status = { ok: true, status: "queued", persisted: true };
  const queued = await service.cancelRun("job:job_1");
  status = { ok: false, status: "missing", error: "任务不存在" };
  const missing = await service.cancelRun("job:job_1");

  assert.equal(detached.statusCode, 409);
  assert.equal(detached.retryable, false);
  assert.match(detached.error, /不持有/);
  assert.equal(queued.statusCode, 409);
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(cancelled, []);
});

test("operation command treats an observed terminal job as idempotently finished", async () => {
  const service = createOperationRunCommandService({
    readJobStatus: async () => ({
      ok: true,
      status: "cancelled",
      persisted: true
    }),
    cancelJob: async () => assert.fail("terminal jobs must not be cancelled again")
  });

  const result = await service.cancelRun("job:job_1");

  assert.equal(result.ok, true);
  assert.equal(result.alreadyFinished, true);
  assert.equal(result.cancelled, true);
  assert.equal(result.state, "cancelled");
});
