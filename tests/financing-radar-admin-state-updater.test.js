"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRadarStateUpdater } = require("../radar-company/financing-radar-admin-state-updater.js");

test("local admin updates reject before invoking mutation or whole-state writes", async () => {
  const forbidden = () => assert.fail("local mutation must not run");
  for (const postgresWikiStore of [null, { isEnabled: () => false, readFinancingRadarState: forbidden }]) {
    const update = createRadarStateUpdater({ postgresWikiStore, stateUpdateService: { updateState: forbidden } });
    const result = await update("retry", forbidden);
    assert.equal(result.code, "RADAR_LOCAL_READ_ONLY");
  }
});

test("admin updater retains the original snapshot even when the mutator changes input in place", async () => {
  const update = createRadarStateUpdater({ postgresWikiStore: {
    readFinancingRadarState: async () => ({ candidates: [{ storageKey: "one", autoIngestJobId: "old" }] }),
    commitFinancingRadarMutation: async ({ expectedRadar, nextRadar }) => {
      assert.equal(expectedRadar.candidates[0].autoIngestJobId, "old");
      assert.equal(nextRadar.candidates[0].autoIngestJobId, "new");
      return { ok: false, code: "RADAR_CANDIDATE_WRITE_CONFLICT" };
    },
    writeFinancingRadarState: async () => assert.fail("no aggregate fallback")
  } });
  const result = await update("test", state => {
    state.financingRadar.candidates[0].autoIngestJobId = "new";
    return { state, changed: 1 };
  });
  assert.equal(result.code, "RADAR_CANDIDATE_WRITE_CONFLICT");
});

test("admin updater skips unchanged work and rejects an incomplete Postgres adapter", async () => {
  const update = createRadarStateUpdater({ postgresWikiStore: {
    readFinancingRadarState: async () => ({}),
    commitFinancingRadarMutation: async () => assert.fail("no write expected")
  } });
  assert.equal((await update("test", () => ({ skipWrite: true }))).ok, true);
  const missing = createRadarStateUpdater({ postgresWikiStore: {
    readFinancingRadarState: async () => ({}), writeFinancingRadarState: async () => assert.fail("no fallback")
  } });
  assert.equal((await missing("test", () => ({}))).ok, false);
});
