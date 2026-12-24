"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  readFinancingRadarState,
  usesFinancingRadarRepository,
  writeFinancingRadarState
} = require("../radar-company/financing-radar-repository-port.js");

test("financing radar repository port delegates only to dedicated capabilities", async () => {
  let persisted = { candidates: [{ id: "candidate_1" }], runs: [] };
  const store = {
    readFinancingRadarState: async () => persisted,
    writeFinancingRadarState: async (next) => {
      persisted = next;
      return { ok: true };
    },
    readAppStateValue: async () => { throw new Error("app state must not be read"); },
    writeAppStateValue: async () => { throw new Error("app state must not be written"); }
  };

  assert.equal(usesFinancingRadarRepository(store), true);
  assert.equal((await readFinancingRadarState({ store })).candidates[0].id, "candidate_1");
  await writeFinancingRadarState({ store, radar: { candidates: [], runs: [] } });
  assert.deepEqual(persisted.candidates, []);
});

test("financing radar repository port fails closed without dedicated capabilities", async () => {
  const store = {
    isEnabled: () => true,
    readAppStateValue: async () => ({ candidates: [{ id: "legacy" }] }),
    writeAppStateValue: async () => ({ ok: true })
  };

  assert.equal(usesFinancingRadarRepository(store), true);
  await assert.rejects(readFinancingRadarState({ store }), /repository reader is required/);
  await assert.rejects(
    writeFinancingRadarState({ store, radar: {} }),
    /repository writer is required/
  );
});

test("financing radar repository port leaves unrelated partial stores to local adapters", () => {
  assert.equal(usesFinancingRadarRepository({ readEntryById: async () => null }), false);
});
