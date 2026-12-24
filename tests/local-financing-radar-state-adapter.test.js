"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLocalFinancingRadarStateAdapter } = require("../storage/local/financing-radar-state-adapter.js");
const { createFinancingRadarStateAccess } = require("../radar-company/financing-radar-state-access.js");

test("local adapter cannot mutate drafts or radar state and returns detached read snapshots", async () => {
  const state = { financingRadar: { candidates: [{ id: "one" }] }, drafts: [{ id: "draft", content: "retained" }] };
  const adapter = createLocalFinancingRadarStateAdapter({ stateAccess: { readState: async () => state,
    writeState: () => assert.fail("no local writes") } });
  await assert.rejects(adapter.writeRadarState({ candidates: [] }), { code: "RADAR_LOCAL_READ_ONLY" });
  await assert.rejects(adapter.writeDraftRecord({ id: "draft", content: "replacement" }), { code: "RADAR_LOCAL_READ_ONLY" });
  (await adapter.readRuntimeState()).financingRadar.candidates.length = 0;
  (await adapter.readDraftById("draft")).content = "changed";
  assert.equal(state.financingRadar.candidates.length, 1);
  assert.equal(state.drafts[0].content, "retained");
  assert.equal(adapter.mirrorRadarStateToFileIfEnabled, undefined);
});

test("local state access cannot bypass restrictions through an injected writable adapter", async () => {
  const access = createFinancingRadarStateAccess({ localRadarStateAdapter: {
    readRuntimeState: async () => ({ entries: [{ title: "same", type: "公司" }], financingRadar: { candidates: [{ companyName: "same" }] } }),
    writeRadarState: () => assert.fail("must not call adapter writer"),
    writeDraftRecord: () => assert.fail("must not call adapter writer")
  } });
  assert.equal((await access.readReconciledState()).financingRadar.candidates.length, 1);
  await assert.rejects(access.writeRadarScan({}, {}), { code: "RADAR_LOCAL_READ_ONLY" });
  await assert.rejects(access.writeDraftRecord({ id: "draft" }), { code: "RADAR_LOCAL_READ_ONLY" });
});
