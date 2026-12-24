const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyRadarStateService } = require("../us-company/radar-state-service.js");

test("US company radar state service uses dedicated postgres state without full-state fallback", async () => {
  let storedRadar = {
    config: { enabled: "1" },
    candidates: [{ id: "candidate_1", nameEn: "Acme AI" }],
    runs: []
  };
  const service = createUsCompanyRadarStateService({
    readState: async () => {
      throw new Error("full state should not be read");
    },
    writeState: async () => {
      throw new Error("full state should not be written");
    },
    postgresWikiStore: {
      readUsCompanyRadarState: async () => storedRadar,
      writeUsCompanyRadarState: async (next) => {
        storedRadar = next;
      }
    }
  });

  const radar = await service.readRadarState();
  assert.equal(radar.config.enabled, "1");
  assert.equal(radar.candidates[0].id, "candidate_1");

  await service.writeRadarState({ config: { enabled: "0" }, candidates: [], runs: [] });
  assert.equal(storedRadar.config.enabled, "0");
});

test("US company radar state service keeps local fallback behind adapter", async () => {
  let state = {
    usCompanyRadar: {
      config: { enabled: "1" },
      candidates: [{ id: "candidate_1" }],
      runs: []
    }
  };
  const service = createUsCompanyRadarStateService({
    readState: async () => state,
    writeState: async (nextState) => {
      state = nextState;
    }
  });

  assert.equal((await service.readRadarState()).candidates[0].id, "candidate_1");
  await service.writeRadarState({ config: { enabled: "0" }, candidates: [], runs: [] });
  assert.equal(state.usCompanyRadar.config.enabled, "0");
});

test("US company radar state service rejects every Postgres app-state fallback", async () => {
  let legacyReads = 0;
  const service = createUsCompanyRadarStateService({
    postgresWikiStore: {
      isEnabled: () => true,
      readUsCompanyRadarState: async () => ({ config: {}, candidates: [], runs: [] }),
      readAppStateValue: async () => {
        legacyReads += 1;
        return { config: { enabled: "1" } };
      },
      writeAppStateValue: async () => ({ ok: true })
    }
  });

  const state = await service.readRadarState();
  assert.equal(state.config.enabled, "0");
  assert.deepEqual(state.candidates, []);
  assert.deepEqual(state.runs, []);
  assert.equal(legacyReads, 0);
  await assert.rejects(
    service.writeRadarState({ config: { enabled: "0" }, candidates: [], runs: [] }),
    /repository writer is required/
  );
});
