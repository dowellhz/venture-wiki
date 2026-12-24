"use strict";
const assert = require("node:assert/strict");
const { createFinancingRadarScanCheckpointService } = require("../../radar-company/financing-radar-scan-checkpoint-service.js");
async function verifyScanArtifacts({ jobs, query, seed }) {
  const id = "scan-artifact-owner";
  await seed(id);
  await query("UPDATE wiki_jobs SET job_type='financing-radar-scan', status='running', lease_id='artifact-first', lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [id]);
  const execution = { jobId: id, leaseId: "artifact-first" };
  const revision = "a".repeat(64);
  const artifact = { version: 1, startedAt: "2026-09-28T00:00:00Z", candidates: [{ companyName: "保留公司", sourceText: "来源正文" }] };
  assert.equal((await jobs.saveRadarScanArtifact(execution, { revision, artifact })).ok, true);
  const saved = (await query("SELECT checkpoint, data, version FROM wiki_jobs WHERE id=$1", [id])).rows[0];
  assert.deepEqual(saved.checkpoint.radarScanArtifacts[revision], artifact);
  assert.deepEqual(saved.checkpoint, saved.data.checkpoint);
  assert.equal(Number(saved.version), saved.data.version);
  assert.equal((await jobs.saveRadarScanArtifact(execution, { revision, artifact })).duplicate, true);
  assert.equal((await jobs.saveRadarScanArtifact(execution, { revision, artifact: { ...artifact, candidates: [] } })).ok, false);
  await query("UPDATE wiki_jobs SET lease_id='artifact-next' WHERE id=$1", [id]);
  assert.equal((await jobs.saveRadarScanArtifact(execution, { revision: "b".repeat(64), artifact })).ok, false);
  execution.leaseId = "artifact-next";
  for (const letter of ["b", "c"]) assert.equal((await jobs.saveRadarScanArtifact(execution, { revision: letter.repeat(64), artifact })).ok, true);
  assert.equal((await jobs.saveRadarScanArtifact(execution, { revision: "d".repeat(64), artifact })).ok, false);
  for (const stage of ["search", "extraction", "rss"]) {
    for (const letter of ["a", "b", "c"]) {
      assert.equal((await jobs.saveRadarScanArtifact(execution, { stage, revision: letter.repeat(64), artifact })).ok, true);
    }
    assert.equal((await jobs.saveRadarScanArtifact(execution, { stage, revision: "d".repeat(64), artifact })).ok, false);
  }
  const stages = (await query("SELECT checkpoint, data FROM wiki_jobs WHERE id=$1", [id])).rows[0];
  assert.equal(Object.keys(stages.checkpoint.radarScanStageArtifacts).length, 9);
  assert.deepEqual(stages.checkpoint, stages.data.checkpoint);
  const unit = { version: 1, data: { pages: [{ url: "https://example.com/retained" }] } };
  for (let index = 0; index < 128; index++) {
    assert.equal((await jobs.saveRadarScanArtifact(execution, {
      stage: "search-unit", revision: index.toString(16).padStart(64, "0"), artifact: unit
    })).ok, true);
  }
  assert.equal((await jobs.saveRadarScanArtifact(execution, { stage: "search-unit", revision, artifact: unit })).ok, false);
  assert.equal((await jobs.saveRadarScanArtifact(execution, {
    stage: "search-unit", revision: "0".repeat(64), artifact: unit
  })).duplicate, true);
  assert.equal((await jobs.saveRadarScanArtifact(execution, {
    stage: "search-unit", revision, artifact: { data: "x".repeat(262144) }
  })).ok, false);
  assert.equal((await jobs.saveRadarScanArtifact({ ...execution, leaseId: "obsolete" }, {
    stage: "search-unit", revision: "0".repeat(64), artifact: unit
  })).ok, false);
  const units = (await query("SELECT checkpoint, data FROM wiki_jobs WHERE id=$1", [id])).rows[0];
  assert.equal(Object.keys(units.checkpoint.radarScanStageArtifacts).filter(key => key.startsWith("search-unit:")).length, 128);
  assert.deepEqual(units.checkpoint, units.data.checkpoint);
  assert.equal((await jobs.saveRadarScanArtifact({ ...execution, leaseId: "obsolete" }, { stage: "search", revision, artifact })).ok, false);
  await query("UPDATE wiki_jobs SET status='completed' WHERE id=$1", [id]);
  assert.equal((await jobs.saveRadarScanArtifact(execution, { revision, artifact })).ok, false);
  const final = (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [id])).rows[0];
  assert.equal(final.checkpoint.draftId, `draft-${id}`);
  assert.equal(Object.keys(final.checkpoint.radarScanArtifacts).length, 3);
  const retryId = "scan-aggregate-retry";
  await seed(retryId);
  const checkpoints = createFinancingRadarScanCheckpointService({ store: jobs });
  async function open(attempt) {
    await query(`UPDATE wiki_jobs SET job_type='financing-radar-scan', status='running', lease_id=$2,
      lease_expires_at=clock_timestamp()+interval '1 minute',
      checkpoint=checkpoint || jsonb_build_object('scanExecution', jsonb_build_object('attempts', $3::integer))
      WHERE id=$1`, [retryId, `lease-${attempt}`, attempt]);
    const checkpoint = (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [retryId])).rows[0].checkpoint;
    return checkpoints.open({ id: retryId, leaseId: `lease-${attempt}`, checkpoint }, {});
  }
  const first = await open(1);
  const searchInput = { subject: "partial sources" };
  const partialSearch = { pages: [], providerFailures: [{ code: "SEARCH_PROVIDER_FAILED", statusCode: 503 }], queryResumeSupported: true };
  await first.runStage("search", searchInput, async () => partialSearch);
  await first.save({ ...artifact, discovery: { ok: false, outcome: "partial" } });
  const second = await open(2);
  assert.equal(second.canResume(), true);
  assert.deepEqual(second.restore().candidates, artifact.candidates);
  const completedSearch = await second.runStage("search", searchInput, async () => ({ pages: [{ url: "https://example.com/recovered" }], providerFailures: [] }));
  const searchHistory = (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [retryId])).rows[0].checkpoint.radarScanStageArtifacts;
  assert.equal(Object.keys(searchHistory).length, 2);
  assert.deepEqual(Object.values(searchHistory).find(value => value.executionAttempt === 1).data, partialSearch);
  const currentSearch = Object.values(searchHistory).find(value => value.executionAttempt === 2);
  assert.equal((await jobs.saveRadarScanArtifact({ jobId: retryId, leaseId: "lease-2" }, {
    stage: "search", revision: "e".repeat(64), artifact: { ...currentSearch, executionAttempt: 3 }
  })).ok, false);
  const success = await second.save({ ...artifact, discovery: { ok: true, outcome: "succeeded" } });
  const history = (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [retryId])).rows[0].checkpoint.radarScanArtifacts;
  assert.equal(Object.keys(history).length, 2);
  assert.equal(Object.values(history).find(value => value.executionAttempt === 1).discovery.ok, false);
  assert.equal((await jobs.saveRadarScanArtifact({ jobId: retryId, leaseId: "lease-2" }, {
    revision: "f".repeat(64), artifact: { ...success, executionAttempt: 3 }
  })).ok, false);
  const third = await open(3);
  assert.deepEqual(await third.runStage("search", searchInput, () => assert.fail("completed search must not rerun")), completedSearch);
  assert.equal(third.canResume(), false);
  assert.equal(third.restore().discovery.ok, true);
}
module.exports = { verifyScanArtifacts };
