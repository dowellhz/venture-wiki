"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresStateReadStore } = require("../storage/postgres/postgres-state-read-store.js");

function reader(readFinancingRadarState) {
  return createPostgresStateReadStore({ readFinancingRadarState, ensureSchema: async () => {},
    getPool: async () => ({ query: async sql => {
      if (sql.includes("wiki_app_state")) return { rows: [
        { key: "financingRadar", value: { lookbackDays: 7, candidates: [{ id: "obsolete" }], runs: [{ id: "old-run" }] } },
        { key: "financingRadarCandidates", value: [{ id: "obsolete-split" }] }
      ] };
      return { rows: [] };
    } })
  });
}

test("full state reads authoritative radar collections even when legacy app-state disagrees", async () => {
  for (const candidates of [[], [{ id: "current", autoIngestStatus: "succeeded" }]]) {
    const radar = { candidates, runs: [], lookbackDays: 14 };
    let calls = 0;
    const state = await reader(async () => { calls++; return radar; }).readState();
    assert.deepEqual(state.financingRadar, radar);
    assert.equal(calls, 1);
  }
});

test("full state propagates migration and storage failures instead of substituting historical records", async () => {
  for (const code of ["RADAR_LEGACY_MIGRATION_REQUIRED", "RADAR_STORAGE_UNAVAILABLE"]) {
    const error = Object.assign(new Error("unavailable"), { code });
    await assert.rejects(reader(async () => { throw error; }).readState(), error);
  }
  await assert.rejects(reader().readState(), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" });
  await assert.rejects(reader(async () => null).readState(), { code: "RADAR_STORAGE_READ_UNCONFIRMED" });
});

test("lightweight client state carries metadata without exposing stale candidate or run arrays", async () => {
  const store = reader(() => assert.fail("lightweight views must not load every radar candidate"));
  for (const state of [await store.readClientState(), await store.readClientStateCore()]) {
    assert.deepEqual(state.financingRadar, { lookbackDays: 7 });
  }
});
