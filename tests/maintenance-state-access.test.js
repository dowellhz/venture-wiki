"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readMaintenanceState } = require("../storage/state/maintenance-state-access.js");
for (const collection of ["jobs", "sources", "entries"]) {
  test(`${collection} maintenance refuses online mutations before reading or externalizing data`, async () => {
    for (const dryRun of [false, undefined, "true"]) {
      const result = await readMaintenanceState({ collection, dryRun,
        postgresStore: { isEnabled: () => true, readMaintenanceCollection: () => assert.fail("no read for unsupported write") },
        readLocalState: () => assert.fail("no local fallback") });
      assert.equal(result.code, "MAINTENANCE_CONDITIONAL_WRITES_REQUIRED");
    }
  });
  test(`${collection} dry run uses authoritative database even if the local mirror is absent`, async () => {
    const state = { [collection]: [{ id: "live" }] };
    const result = await readMaintenanceState({ collection, dryRun: true,
      postgresStore: { isEnabled: () => true, readMaintenanceCollection: async () => state[collection] }, readLocalState: () => assert.fail("not needed") });
    assert.equal(result.ok, true); assert.equal(result.source, "postgres"); assert.deepEqual(result.state, state);
  });
  test(`${collection} database failures or missing collections never fall back to stale files`, async () => {
    for (const readMaintenanceCollection of [async () => { throw new Error("offline"); }, async () => undefined]) {
      const result = await readMaintenanceState({ collection, dryRun: true,
        postgresStore: { isEnabled: () => true, readMaintenanceCollection }, readLocalState: () => assert.fail("no fallback") });
      assert.equal(result.ok, false); assert.equal(result.state, undefined);
    }
  });
}
test("local maintenance retains the guarded file workflow and rejects unknown collections", async () => {
  const state = { jobs: [] };
  const result = await readMaintenanceState({ collection: "jobs", readLocalState: async () => state });
  assert.equal(result.source, "file"); assert.equal(result.state, state);
  assert.equal((await readMaintenanceState({ collection: "unknown", readLocalState: () => assert.fail("invalid collection") })).ok, false);
});
