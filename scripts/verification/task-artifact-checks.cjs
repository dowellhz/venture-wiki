"use strict";
const assert = require("node:assert/strict");
const { createPostgresTaskArtifactObservationStore } = require("../../storage/postgres/task-artifacts/postgres-task-artifact-observation-store.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");

const { retireModelBudgetCheckpoint } = require("../../ai/model-budget-retirement.js");

async function verifyTaskArtifacts({ pool, query }) {
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const limits = { maxArtifactBytes: 400000, maxTaskBytes: 700000, maxArtifacts: 2 };
  const store = createPostgresRadarModelBudgetStore({ withClient, artifactLimits: limits });
  const identity = { jobId: "artifact-job", leaseId: "owner", taskId: "artifact-task", candidateKey: "artifact-candidate" };
  await query("INSERT INTO wiki_jobs(id,job_type,status,lease_id,lease_expires_at) VALUES ($1,'ingest','running',$2,clock_timestamp()+interval '5 minutes')", [identity.jobId, identity.leaseId]);
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data) VALUES ($1,$2::jsonb)", [identity.candidateKey, JSON.stringify({ autoIngestJobId: identity.jobId, autoIngestTaskId: identity.taskId })]);
  const value = { body: "vector evidence ".repeat(20000) };
  const saved = await store.writeRadarModelArtifact(identity, value, { requestKey: "a".repeat(64) });
  assert.equal(saved.ok, true, saved.error);
  assert(saved.reference.bytes > 262144);
  assert.deepEqual((await store.findRadarModelArtifact(identity, "a".repeat(64))).value, value);
  assert.equal((await store.findRadarModelArtifact(identity, "b".repeat(64))).found, false);
  assert.equal((await store.writeRadarModelArtifact(identity, { different: true }, { requestKey: "a".repeat(64) })).ok, false);
  assert.equal((await store.writeRadarModelArtifact(identity, value)).duplicate, true);
  assert.equal((await store.writeRadarModelArtifact(identity, value, { requestKey: "b".repeat(64) })).duplicate, true);
  assert.equal((await store.writeRadarModelArtifact(identity, value, { requestKey: "c".repeat(64) })).ok, false, "aliases cannot grow beyond original binding capacity");
  assert.deepEqual((await store.readRadarModelArtifact(identity, saved.reference)).value, value);
  const usage = () => query("SELECT used_count,used_bytes,max_artifacts FROM wiki_task_artifact_owners WHERE task_id=$1", [identity.taskId]);
  assert.equal((await usage()).rows[0].used_count, 1);
  assert.equal((await store.readRadarModelArtifact({ ...identity, taskId: "other" }, saved.reference)).ok, false);
  assert.equal((await store.writeRadarModelArtifact({ ...identity, leaseId: "stale" }, { stale: true })).ok, false);
  const reduced = createPostgresRadarModelBudgetStore({ withClient, artifactLimits: { maxArtifactBytes: 10, maxTaskBytes: 10, maxArtifacts: 1 } });
  assert.equal((await reduced.writeRadarModelArtifact(identity, value)).duplicate, true, "deployment reduction cannot reject the original artifact");
  const expanded = createPostgresRadarModelBudgetStore({ withClient, artifactLimits: { ...limits, maxArtifacts: 100 } });
  const attempts = await Promise.all([expanded.writeRadarModelArtifact(identity, { n: 1 }), expanded.writeRadarModelArtifact(identity, { n: 2 })]);
  assert.equal(attempts.filter(result => result.ok).length, 1);
  assert.equal((await usage()).rows[0].used_count, 2);
  assert.equal((await usage()).rows[0].max_artifacts, 2);
  // Retaining the owner counters prevents payload cleanup from recreating free capacity.
  await query("DELETE FROM wiki_task_artifacts WHERE task_id=$1", [identity.taskId]);
  assert.equal((await store.writeRadarModelArtifact(identity, { n: 3 })).ok, false);
  assert.equal((await store.readRadarModelArtifact(identity, saved.reference)).ok, false);
  assert.equal((await store.findRadarModelArtifact(identity, "a".repeat(64))).ok, false);

  const reader = await pool.connect();
  try {
    await reader.query("BEGIN READ ONLY");
    const page = await createPostgresTaskArtifactObservationStore({ query: reader.query.bind(reader) }).readTaskArtifactObservations({ limit: 1 });
    assert.equal(page.ok, true);
    assert.equal(page.invalidRecords, 0);
    const record = page.records[0];
    assert.equal(record.taskId, identity.taskId);
    assert.equal(record.retainedPayloadBytes, 0);
    assert.equal(record.payloadColumnBytes, 0);
    assert(record.chargedBytes > 262144);
    assert.equal(record.chargedArtifacts, 2);
    assert.equal(record.retainedBindingCount, 2);
    assert.equal(record.missingPayloadBindings, 2);
    assert.equal(record.budgetRecord.present, false);
    await reader.query("COMMIT");
  } finally { await reader.query("ROLLBACK"); reader.release(); }

  // Wait on the quota row until after lease expiry: the entire artifact write must roll back.
  await query("UPDATE wiki_task_artifact_owners SET max_artifacts=3 WHERE task_id=$1", [identity.taskId]);
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT task_id FROM wiki_task_artifact_owners WHERE task_id=$1 FOR UPDATE", [identity.taskId]);
    await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '1 second' WHERE id=$1", [identity.jobId]);
    const pending = store.writeRadarModelArtifact(identity, { mustRollback: true });
    let waiting = false;
    for (let attempt = 0; attempt < 30 && !waiting; attempt++) {
      waiting = (await query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%wiki_task_artifact_owners%') AS waiting")).rows[0].waiting;
      if (!waiting) await new Promise(resolve => setTimeout(resolve, 10));
    }
    await blocker.query("SELECT pg_sleep(1.1)");
    await blocker.query("COMMIT");
    assert.equal((await pending).ok, false);
    assert.equal(waiting, true, "writer must actually wait on the artifact owner lock");
    assert.equal((await usage()).rows[0].used_count, 2);
    assert.equal((await query("SELECT count(*)::int AS count FROM wiki_task_artifacts WHERE task_id=$1", [identity.taskId])).rows[0].count, 0);
  } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  // A previously created store must observe a later retirement even with a live lease.
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id=$1", [identity.jobId]);
  const retired = retireModelBudgetCheckpoint({ version: 1, taskId: identity.taskId, startedAt: 100,
    limits: { maxCalls: 2, maxTokens: 1000, maxDurationMs: 1000 }, calls: [] },
  { nowMs: 2000, fingerprint: "artifact-retirement-fixture" });
  assert.equal(retired.retired, true);
  assert.equal((await store.writeRadarModelBudget(identity, retired.checkpoint)).ok, true);
  const beforeRetiredAccess = (await usage()).rows[0];
  for (const result of [
    await store.findRadarModelArtifact(identity, "d".repeat(64)),
    await store.readRadarModelArtifact(identity, saved.reference),
    await store.writeRadarModelArtifact(identity, { mustNotRecreate: true }, { requestKey: "d".repeat(64) })
  ]) {
    assert.equal(result.code, "RADAR_MODEL_BUDGET_RETIRED");
    assert.equal(result.found, undefined);
  }
  assert.deepEqual((await usage()).rows[0], beforeRetiredAccess);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_task_artifacts WHERE task_id=$1", [identity.taskId])).rows[0].count, 0);
}
module.exports = { verifyTaskArtifacts };
