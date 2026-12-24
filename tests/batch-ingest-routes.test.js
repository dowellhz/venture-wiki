"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createBatchIngestRoutes } = require("../routes/batch-ingest-routes.js");

test("batch ingest routes prefer the Content Generation module ports", async () => {
  const calls = [];
  const responses = [];
  const routes = createBatchIngestRoutes({
    json: async (_res, payload, status) => { responses.push({ payload, status }); },
    readBodyJson: async () => ({ companyNames: ["示例公司"] }),
    batchIngestQueue: {
      submitBatch: async () => { throw new Error("concrete queue must not be called"); },
      getBatchStatus: async () => { throw new Error("concrete queue must not be called"); },
      listRecentBatches: async () => { throw new Error("concrete queue must not be called"); }
    },
    submitBatch: async (message) => { calls.push(["submit", message]); return { ok: true, batchId: "batch_1" }; },
    readBatchStatus: async (batchId) => { calls.push(["status", batchId]); return { ok: true, batchId }; },
    readRecentBatches: async (limit) => { calls.push(["recent", limit]); return { ok: true, batches: [] }; }
  });

  await routes.handle({ method: "POST" }, {}, new URL("http://localhost/api/batch-ingest"));
  await routes.handle({ method: "GET" }, {}, new URL("http://localhost/api/batch-ingest/status?batchId=batch_1"));
  await routes.handle({ method: "GET" }, {}, new URL("http://localhost/api/batch-ingest/recent?limit=5"));

  assert.deepEqual(calls, [
    ["submit", { companyNames: ["示例公司"] }],
    ["status", "batch_1"],
    ["recent", "5"]
  ]);
  assert.equal(responses.length, 3);
});
