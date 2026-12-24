"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryDeleteStateAdapter } = require("../storage/local/entry-delete-state-adapter.js");
const { createEntryDeleteActionService } = require("../entry/entry-delete-action-service.js");

function fixture(candidates = []) {
  return {
    entries: [{ id: "entry-1", sourceIds: ["source-1"] }], drafts: [],
    sources: [{ id: "source-1", entryIds: ["entry-1"] }],
    financingRadar: { candidates, runs: [{ id: "old-run" }] }
  };
}

for (const binding of ["entryId", "autoIngestEntryId"]) {
  test(`local deletion refuses radar ${binding} binding before any mutation or vector call`, async () => {
    // Missing candidate identity must not evade the ownership check.
    const state = fixture([{ [binding]: " entry-1 ", status: "failed" }]);
    const original = structuredClone(state);
    const adapter = createEntryDeleteStateAdapter({
      readState: async () => state,
      writeState: async () => assert.fail("must not write"),
      vectorStore: { deleteBySourceIds: async () => assert.fail("must not delete vectors") }
    });
    const result = await adapter.deleteEntry({ entryId: "entry-1" });
    assert.equal(result.ok, false);
    assert.equal(result.code, "RADAR_LOCAL_READ_ONLY");
    assert.equal(result.retryable, false);
    assert.deepEqual(state, original);
    result.state.entries.length = 0;
    assert.deepEqual(state, original);
  });
}

test("unrelated local entry deletion preserves the entire radar projection without reconciliation", async () => {
  const state = fixture([{ id: "candidate-2", entryId: "missing-entry", status: "已入库" }]);
  const original = structuredClone(state);
  let saved;
  const adapter = createEntryDeleteStateAdapter({
    readState: async () => state,
    writeState: async (value) => { saved = value; }
  });
  const result = await adapter.deleteEntry({ entryId: "entry-1" });
  assert.equal(result.ok, true);
  assert.equal(saved.entries.length, 0);
  assert.deepEqual(saved.financingRadar, original.financingRadar);
  assert.deepEqual(state, original);
});

test("compact delete response preserves the local storage restriction code", async () => {
  const state = fixture([{ entryId: "entry-1" }]);
  const service = createEntryDeleteActionService({
    canUseEntryDeleteRepository: () => false,
    appendAuditEvent: async () => {},
    legacyStateAdapter: createEntryDeleteStateAdapter({ readState: async () => state })
  });
  const result = await service.deleteEntry({ entryId: "entry-1", responseMode: "compact" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "RADAR_LOCAL_READ_ONLY");
  assert.equal(result.retryable, false);
  assert.equal(result.state, undefined);
});
