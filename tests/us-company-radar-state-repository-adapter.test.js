"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  readUsCompanyRadarState,
  writeUsCompanyRadarState
} = require("../us-company/radar-state-repository-adapter.js");

test("US radar state adapter prefers the dedicated repository", async () => {
  let legacyReads = 0;
  const state = await readUsCompanyRadarState({
    store: {
      isEnabled: () => true,
      readUsCompanyRadarState: async () => ({
        config: { enabled: "1" },
        candidates: [],
        runs: []
      }),
      readAppStateValue: async () => {
        legacyReads += 1;
        return { config: { enabled: "0" } };
      }
    }
  });

  assert.equal(state.config.enabled, "1");
  assert.equal(legacyReads, 0);
});

test("US radar state adapter never falls back after PostgreSQL migration", async () => {
  let legacyReads = 0;
  const state = await readUsCompanyRadarState({
    store: {
      isEnabled: () => true,
      readUsCompanyRadarState: async () => ({ config: {}, candidates: [], runs: [] }),
      readAppStateValue: async () => {
        legacyReads += 1;
        return { candidates: [{ id: "legacy_candidate" }] };
      }
    }
  });

  assert.deepEqual(state, { config: {}, candidates: [], runs: [] });
  assert.equal(legacyReads, 0);
});

test("US radar state adapter fails closed for an enabled Postgres store without dedicated capabilities", async () => {
  const store = {
    isEnabled: () => true,
    readAppStateValue: async () => ({ config: { enabled: "1" } }),
    writeAppStateValue: async () => ({ ok: true })
  };

  await assert.rejects(readUsCompanyRadarState({ store }), /repository reader is required/);
  await assert.rejects(
    writeUsCompanyRadarState({ store, radar: { config: {} } }),
    /repository writer is required/
  );
});

test("US radar state adapter preserves explicit non-Postgres app-state compatibility", async () => {
  const appState = {};
  const store = {
    readAppStateValue: async (key, fallback) => appState[key] || fallback,
    writeAppStateValue: async (key, value) => {
      appState[key] = value;
      return { ok: true };
    }
  };

  await writeUsCompanyRadarState({
    store,
    radar: { config: { enabled: "0" }, candidates: [], runs: [] }
  });
  const state = await readUsCompanyRadarState({ store });

  assert.equal(state.config.enabled, "0");
});
