"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPersistentCoordinationLease } = require("../shared/persistent-coordination-lease.js");
const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");

test("persistent coordination leases reject a concurrent owner and an old release cannot delete a replacement", async () => {
  const store = createDurablePipelineStore();
  let heartbeat;
  const lease = createPersistentCoordinationLease({ store, namespace: "test",
    scheduleInterval: (callback) => { heartbeat = callback; return 1; }, cancelInterval: () => {} });
  const first = await lease.acquire("scan");
  assert.ok(first);
  assert.equal(await lease.acquire("scan"), null);
  store.records.get("test:scan").leaseId = "replacement";
  await heartbeat();
  assert.equal(first.signal.aborted, true);
  await first();
  await first();
  assert.equal(store.records.get("test:scan").leaseId, "replacement");
});
