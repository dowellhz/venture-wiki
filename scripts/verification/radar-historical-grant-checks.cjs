"use strict";
const assert = require("node:assert/strict");
const { createPostgresRadarStore } = require("../../storage/postgres/postgres-radar-store.js");
const { stableHash, writeAppStateValueWithClient } = require("../../storage/postgres/postgres-wiki-utils.js");
const { createFinancingHistoricalRecoveryAdminService } = require("../../radar-company/financing-historical-recovery-admin-service.js");
const { writeStdout } = require("../../shared/cli-output.js");

async function verifyHistoricalGrant({ query, withClient }) {
  const store = createPostgresRadarStore({ query, withClient, stableHash, writeAppStateValueWithClient });
  const original = { id: "historical-grant", storageKey: "historical-grant", autoIngestAttempts: 2,
    autoIngestStatus: "failed", autoIngestDraftId: "preserved", workflow: {
      stage: "terminal_failed", outcome: "failed", blockingCode: "queue-stalled" } };
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data) VALUES ($1,$2::jsonb)",
    [original.storageKey, JSON.stringify(original)]);
  const read = async () => (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [original.storageKey])).rows[0].data;
  const service = createFinancingHistoricalRecoveryAdminService({ getConfig: () => ({}),
    updateRadarState: async (_, mutate) => {
      const expectedRadar = { candidates: [await read()] };
      const result = mutate({ financingRadar: structuredClone(expectedRadar) });
      if (result.skipWrite) return { ok: true, result };
      const saved = await store.commitFinancingRadarMutation({ expectedRadar, nextRadar: result.state.financingRadar });
      return saved.ok ? { ok: true, result } : saved;
    } });
  const preview = await service.preview({ candidateId: original.id });
  assert.equal(preview.ok, true);
  assert.deepEqual(await read(), original);
  const request = { candidateId: original.id, expectedSnapshotHash: preview.snapshotHash, evidence: "verified-cohort-report" };
  // Payload identity remains authoritative evidence even when the candidate lost its job binding.
  for (const [index, radarTask] of [
    { taskId: preview.taskId, candidateKey: "different-key" },
    { taskId: "different-business", candidateKey: original.storageKey }
  ].entries()) {
    await query("INSERT INTO wiki_jobs (id,job_type,status,payload,data) VALUES ($1,'ingest',$2,$3::jsonb,'{}'::jsonb)",
      [`orphan-historical-${index}`, index ? "running" : "queued", JSON.stringify({ radarTask })]);
    assert.equal((await service.grant(request)).code, "RADAR_CANDIDATE_JOB_ACTIVE");
    assert.deepEqual(await read(), original);
    await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [`orphan-historical-${index}`]);
  }
  const results = await Promise.all([service.grant(request), service.grant(request)]);
  assert.equal(results.filter(result => result.ok).length, 1);
  const granted = await read();
  assert.equal(granted.autoIngestAttempts, 2);
  assert.equal(granted.autoIngestDraftId, "preserved");
  assert.equal(granted.autoIngestHistoricalGrant.maxAttempts, 3);
  assert.equal(await store.patchFinancingRadarCandidate(granted, { autoIngestHistoricalGrant: null }), null);
  assert.equal(await store.patchFinancingRadarCandidate(granted, { autoIngestHistoricalGrant: null }, query, ["autoIngestHistoricalGrant"]), null);
  assert.equal(await store.patchFinancingRadarCandidate(granted, { autoIngestHistoricalGrant: {
    ...granted.autoIngestHistoricalGrant, maxAttempts: 999 } }), null);
  assert.equal(await store.patchFinancingRadarCandidate(granted, { autoIngestAttempts: 0 }), null);
  assert.equal(await store.patchFinancingRadarCandidate(granted, { autoIngestAttempts: null }, query, ["autoIngestAttempts"]), null);
  assert.ok(await store.patchFinancingRadarCandidate(granted, { autoIngestAttempts: 3 }));
  const spent = await read();
  assert.equal(await store.patchFinancingRadarCandidate(spent, { autoIngestAttempts: 2 }), null);
  assert.ok(await store.patchFinancingRadarCandidate(spent, { autoIngestError: "visible diagnostic" }));
  writeStdout("PASS historical grant preview is read-only, reverse active job identities block grants, concurrent grants admit once, immutable allowance and artifacts survive updates");
}
module.exports = { verifyHistoricalGrant };
