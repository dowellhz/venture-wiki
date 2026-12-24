"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { startServerRuntime } = require("../server/server-lifecycle.js");

test("API can release batch ingest and maintenance scheduler execution", async () => {
  const calls = [];
  await startServerRuntime({
    stateStore: { ensureDataDir: async () => calls.push("state") },
    postgresWikiStore: {},
    appendAuditEvent: async () => {},
    feishuLongConnectionService: { start: async () => calls.push("feishu") },
    batchIngestQueue: { start: async () => calls.push("batch") },
    resumePersistedJobs: async () => ({ resumed: [], reconciled: [] }),
    createPersistedJobRunner: () => null,
    jobLogger: { info() {}, error() {} },
    resumableJobTypes: [],
    batchIngestQueueEnabled: false,
    maintenanceSchedulersEnabled: false,
    fileSnapshotEnabled: false
  });
  assert.deepEqual(calls, ["state", "feishu"]);
});
