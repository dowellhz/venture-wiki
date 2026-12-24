"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingHistoricalRecoveryAdminService } = require("../radar-company/financing-historical-recovery-admin-service.js");
function fixture() {
  let state = { financingRadar: { candidates: [{ id: "one", storageKey: "key", autoIngestAttempts: 2,
    autoIngestStatus: "failed", workflow: { outcome: "failed", stage: "terminal_failed", blockingCode: "queue-stalled" } }] } };
  let writes = 0;
  const service = createFinancingHistoricalRecoveryAdminService({ getConfig: () => ({}),
    updateRadarState: async (_, mutate) => {
      const result = mutate(structuredClone(state));
      if (!result.skipWrite) { writes++; state = result.state; }
      return { ok: true, result };
    } });
  return { service, writes: () => writes, candidate: () => state.financingRadar.candidates[0] };
}
test("preview is read-only; grant requires exact snapshot and evidence and cannot be repeated", async () => {
  const f = fixture();
  const preview = await f.service.preview({ candidateId: "one" });
  assert.equal(preview.ok, true);
  assert.equal(f.writes(), 0);
  assert.equal((await f.service.grant({ candidateId: "one", expectedSnapshotHash: "old", evidence: "report" })).ok, false);
  assert.equal((await f.service.grant({ candidateId: "one", expectedSnapshotHash: preview.snapshotHash })).ok, false);
  assert.equal((await f.service.grant({ candidateId: "one", expectedSnapshotHash: preview.snapshotHash, evidence: "report" })).ok, true);
  assert.equal(f.writes(), 1);
  assert.equal(f.candidate().autoIngestAttempts, 2);
  assert.equal((await f.service.grant({ candidateId: "one", expectedSnapshotHash: preview.snapshotHash, evidence: "report" })).code, "RADAR_HISTORICAL_GRANT_EXISTS");
});
test("candidate changes invalidate reviewed snapshot and storage conflict remains a failure", async () => {
  const f = fixture(); const preview = await f.service.preview({ candidateId: "one" });
  f.candidate().sourceText = "changed";
  assert.equal((await f.service.grant({ candidateId: "one", expectedSnapshotHash: preview.snapshotHash, evidence: "report" })).code, "RADAR_HISTORICAL_GRANT_CONFLICT");
  const service = createFinancingHistoricalRecoveryAdminService({ getConfig: () => ({}),
    updateRadarState: async () => ({ ok: false, code: "conflict" }) });
  assert.equal((await service.grant({ candidateId: "one" })).code, "conflict");
});
