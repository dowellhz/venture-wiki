"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createJobRoutes } = require("../routes/job-routes.js");

test("job routes prefer Workflow Runtime contracts", async () => {
  const calls = [];
  const responses = [];
  const routes = createJobRoutes({
    json: async (_res, payload, status) => { responses.push([payload, status]); },
    readBodyJson: async (req) => req.body,
    cancelJob: async () => { throw new Error("direct cancel must not be called"); },
    getJobStatus: async () => { throw new Error("direct status must not be called"); },
    cleanupPersistedJobs: async () => { throw new Error("direct cleanup must not be called"); },
    executeWorkflowCommand: async (name, message) => {
      calls.push([name, message]);
      return { ok: true };
    },
    readWorkflowJobStatus: async (message) => {
      calls.push(["workflow.job.status", message]);
      return { ok: true, status: "running" };
    }
  });

  await routes.handle(
    { method: "POST", body: { jobId: "job_1" } }, {},
    new URL("http://localhost/api/jobs/cancel")
  );
  await routes.handle(
    { method: "GET" }, {},
    new URL("http://localhost/api/jobs/status?jobId=job_1")
  );
  await routes.handle(
    { method: "POST", body: { maxCompleted: 10 } }, {},
    new URL("http://localhost/api/jobs/cleanup")
  );

  assert.deepEqual(calls, [
    ["workflow.job.cancel", { jobId: "job_1" }],
    ["workflow.job.status", { jobId: "job_1" }],
    ["workflow.job.cleanup", { maxCompleted: 10 }]
  ]);
  assert.equal(responses.length, 3);
});
