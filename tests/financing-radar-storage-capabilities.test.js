"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { assertFinancingRadarWorkerStorage } = require("../radar-company/financing-radar-storage-capabilities.js");

test("worker requires enabled authoritative storage and all critical write capabilities", () => {
  for (const store of [null, {}, { isEnabled: () => false }]) {
    assert.throws(() => assertFinancingRadarWorkerStorage(store), { code: "RADAR_LOCAL_READ_ONLY" });
  }
  const methods = ["readFinancingRadarState", "writeFinancingRadarScan", "patchFinancingRadarCandidate",
    "commitFinancingRadarMutation", "readRadarModelBudget", "writeRadarModelBudget", "claimRadarScanJob", "enqueueRadarScanJob",
    "readFinancingRadarDrafts", "archiveDraftRecord", "listExpiredDraftRadarCandidates"];
  const store = { isEnabled: () => true, ...Object.fromEntries(methods.map(name => [name, () => {}])) };
  assert.doesNotThrow(() => assertFinancingRadarWorkerStorage(store));
  for (const capability of methods) assert.throws(() => assertFinancingRadarWorkerStorage({ ...store, [capability]: undefined }),
    { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE", capability });
});

test("scheduler checks refreshed storage before manual jobs, scans and ingestion", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  let refreshed = false;
  const forbidden = () => assert.fail("work must not begin without durable storage");
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => ({}), refreshProcessEnv: () => { refreshed = true; },
    assertStorageReady: () => { assert.equal(refreshed, true); assertFinancingRadarWorkerStorage(null); },
    consumeManualScanJob: forbidden, radarRunner: { isRunning: () => false, runOnce: forbidden },
    financingAutoIngestRunner: { autoIngestFinancingCandidates: forbidden },
    workerConfigReader: { read: forbidden }
  });
  await assert.rejects(scheduler.runIfDue("interval"), { code: "RADAR_LOCAL_READ_ONLY" });
  await assert.rejects(scheduler.runManualOnce(), { code: "RADAR_LOCAL_READ_ONLY" });
  await assert.rejects(scheduler.autoIngestPendingIfIdle({ autoIngestEnabled: true }), { code: "RADAR_LOCAL_READ_ONLY" });
});
