"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIndustryDocumentWorkerHealthStore,
  readIndustryDocumentWorkerHealthSync
} = require("../industry-document/industry-document-worker-health.js");

test("industry document worker health store updates injected storage atomically", async () => {
  const calls = [];
  const store = createIndustryDocumentWorkerHealthStore({
    filePath: "/data/industry-document-worker-health.json",
    now: () => "2026-07-23T08:00:00.000Z",
    fsPromises: {
      mkdir: async (...args) => calls.push(["mkdir", ...args]),
      writeFile: async (...args) => calls.push(["writeFile", ...args]),
      rename: async (...args) => calls.push(["rename", ...args])
    }
  });
  await store.update({ status: "running", queuedJobs: 1 });
  assert.equal(store.read().queuedJobs, 1);
  assert.equal(calls[0][0], "mkdir");
  assert.equal(calls[1][0], "writeFile");
  assert.equal(calls[2][0], "rename");
});

test("industry document worker health reader marks stale snapshots", () => {
  const result = readIndustryDocumentWorkerHealthSync("/health.json", {
    readFileSync: () => JSON.stringify({
      status: "running",
      updatedAt: "2026-07-23T07:59:00.000Z"
    }),
    nowMs: Date.parse("2026-07-23T08:00:00.000Z"),
    staleAfterMs: 30_000
  });
  assert.equal(result.status, "stale");
  assert.equal(result.stale, true);
});
