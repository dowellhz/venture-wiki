"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createApiRouteTestbed } = require("./helpers/api-route.js");
const { createApiOperationRuntime } = require("../routes/api-operation-runtime.js");

test("api router exposes unified operation runs to an authenticated reader", async () => {
  const getJobStatus = async () => ({
    activeJobs: [{
      jobId: "job_1",
      type: "company-ingest",
      status: "running",
      payload: { companyName: "示例科技" }
    }],
    completedJobs: []
  });
  const postgresWikiStore = {
    readLintStatus: async () => ({
      ok: true,
      lintRuns: [{
        id: "lint_1",
        status: "succeeded",
        summary: { healthScore: 98 }
      }]
    }),
    readCompanyEntryRefs: async () => [],
    readJobs: async () => []
  };
  const testbed = createApiRouteTestbed({
    ...createApiOperationRuntime({ getJobStatus, postgresWikiStore })
  });

  const { handled, payload, res } = await testbed.handle(
    "/api/operations?sources=job,wiki_lint&limit=20"
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.runs.map((run) => run.source), ["job", "wiki_lint"]);
  assert.deepEqual(payload.runs[0].actions, []);
  assert.deepEqual(testbed.calls, ["GET /api/operations"]);
});

test("api router projects US radar and batch ingestion runs for administrators", async () => {
  const getJobStatus = async () => ({ activeJobs: [], completedJobs: [] });
  const batchIngestQueue = {
    listRecentBatches: async () => ({
      ok: true,
      batches: [{
        batchId: "batch_1",
        updatedAt: "2026-07-31T09:00:00.000Z",
        metrics: { total: 2, succeeded: 2, failed: 0 }
      }]
    })
  };
  const postgresWikiStore = {
    readRecentUsCompanyRadarRuns: async () => ({
      runs: [{
        id: "us_run_1",
        status: "succeeded",
        finishedAt: "2026-07-31T10:00:00.000Z",
        found: 3,
        autoPublished: 1
      }]
    }),
    readCompanyEntryRefs: async () => [],
    readJobs: async () => []
  };
  const testbed = createApiRouteTestbed({
    authService: {
      requireAuth: async () => ({ username: "admin", role: "admin" })
    },
    ...createApiOperationRuntime({ getJobStatus, postgresWikiStore, batchIngestQueue })
  });

  const { handled, payload, res } = await testbed.handle(
    "/api/operations?sources=us_company_radar,batch_ingest"
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.runs.map((run) => run.source), [
    "us_company_radar",
    "batch_ingest"
  ]);
  assert.equal(payload.runs[0].actions[0].targetId, "us-radar");
  assert.equal(payload.runs[1].actions[0].targetId, "ingest");
});

test("api router delegates admin operation cancellation to the job domain", async () => {
  const cancelled = [];
  const cancelJob = async (payload) => {
    cancelled.push(payload);
    return { ok: true, cancelled: true };
  };
  const getJobStatus = async () => ({
    ok: true,
    jobId: "job_1",
    status: "running",
    persisted: false
  });
  const testbed = createApiRouteTestbed({
    authService: {
      requireAuth: async () => ({ username: "admin", role: "admin" })
    },
    ...createApiOperationRuntime({ cancelJob, getJobStatus })
  });

  const { handled, payload, res } = await testbed.handle(
    "/api/operations/job%3Ajob_1/cancel",
    { method: "POST" }
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.state, "cancel_requested");
  assert.deepEqual(cancelled, [{ jobId: "job_1", actor: "admin" }]);
  assert.deepEqual(testbed.calls, ["POST /api/operations/:id/cancel"]);
});

test("production-shaped API prefers the injected Control Plane operation service", async () => {
  const calls = [];
  const testbed = createApiRouteTestbed({
    operationRunService: {
      listRuns: async (options) => {
        calls.push(options);
        return { ok: true, runs: [], summary: { total: 0 }, warnings: [] };
      },
      getRun: async () => ({ ok: false, statusCode: 404 })
    },
    operationRunCommandService: {
      cancelRun: async () => ({ ok: true })
    },
    getJobStatus: async () => {
      throw new Error("concrete job reader should not be used");
    }
  });

  const { handled, payload, res } = await testbed.handle("/api/operations?sources=job&limit=9");

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.deepEqual(calls, [{
    sources: ["job"],
    limit: "9",
    state: null,
    outcome: null,
    allowCommands: false
  }]);
});
