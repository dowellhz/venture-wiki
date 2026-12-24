"use strict";
const assert = require("node:assert/strict");
const { createRadarRetentionCleanupStore } = require("../../storage/jobs/radar-retention-cleanup-store.js");
const { writeStdout } = require("../../shared/cli-output.js");

async function verifyRadarRetention({ query, pool }) {
  const store = createRadarRetentionCleanupStore({ query });
  const options = { candidateMaxAgeMs: 30 * 86400000, nowMs: Date.parse("2099-01-01"), maxRuns: 10000 };
  const seed = async (suffix, data = {}, columns = {}) => {
    const key = `retention-${suffix}`;
    await query(`INSERT INTO wiki_financing_radar_candidates
      (candidate_key, status, auto_ingest_status, workflow_stage, workflow_outcome, updated_at, data, work_checkpoint, lease_expires_at)
      VALUES ($1, $2, $3, 'archived', $4, clock_timestamp()-interval '1 year', $5::jsonb, $6::jsonb, $7)`,
    [key, columns.status || "已归档", columns.autoStatus || "", columns.outcome || "archived",
      JSON.stringify(data), JSON.stringify(columns.checkpoint || {}), columns.lease || null]);
    return key;
  };
  const addCheckpoint = (key, namespace, status) => query(`INSERT INTO wiki_pipeline_stage_checkpoints
    (task_id, namespace, owner_type, owner_id, status, data) VALUES ($1, $2, 'radar_candidate', $3, $4, '{}'::jsonb)`,
  [`${namespace}:${key}`, namespace, key, status]);
  const protectedKeys = [];
  protectedKeys.push(await seed("draft", { autoIngestDraftId: "visible-draft" }));
  protectedKeys.push(await seed("partial-work", {}, { checkpoint: { body: "retained output" } }));
  protectedKeys.push(await seed("lease", {}, { lease: new Date(Date.now() + 300000).toISOString() }));
  protectedKeys.push(await seed("retry", { autoIngestNextRetryAt: "2026-09-29T00:00:00Z" }));
  protectedKeys.push(await seed("suppressed", { autoIngestSuppression: { blocked: true } }));
  protectedKeys.push(await seed("failed", {}, { status: "新公司，待入库", autoStatus: "failed", outcome: "failed" }));
  protectedKeys.push(await seed("bound", { autoIngestJobId: "retention-bound-job" }));
  await query("INSERT INTO wiki_jobs (id, job_type, status, data) VALUES ('retention-bound-job', 'ingest-materials', 'cancelled', '{}'::jsonb)");
  for (const state of ["pending", "waiting"]) {
    const key = await seed(`recovery-${state}`);
    protectedKeys.push(key);
    await addCheckpoint(key, "radar-job-recovery-v1", state);
  }
  const artifact = await seed("artifact");
  protectedKeys.push(artifact);
  await addCheckpoint(artifact, "research-stage", "completed");
  const fresh = await seed("fresh");
  await query("UPDATE wiki_financing_radar_candidates SET updated_at=clock_timestamp() WHERE candidate_key=$1", [fresh]);
  protectedKeys.push(fresh);
  const deletable = [await seed("finished"), await seed("budget-only"), await seed("recovery-completed")];
  await addCheckpoint(deletable[1], "radar-model-budget-v1", "running");
  await addCheckpoint(deletable[2], "radar-job-recovery-v1", "completed");
  assert.equal((await store.readCleanupPreview(options)).financing.candidates, 3);
  assert.equal((await store.cleanup(options)).financing.candidates, 3);
  assert.equal((await query("SELECT candidate_key FROM wiki_financing_radar_candidates WHERE candidate_key=ANY($1::text[])", [protectedKeys])).rows.length, protectedKeys.length);
  assert.equal((await query("SELECT 1 FROM wiki_pipeline_stage_checkpoints WHERE owner_id=$1", [deletable[1]])).rows.length, 1);

  const racing = await seed("concurrent-retry");
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query(`UPDATE wiki_financing_radar_candidates SET auto_ingest_status='queued', version=version+1,
      data='{"autoIngestJobId":"new-job","autoIngestDraftId":"new-draft"}'::jsonb WHERE candidate_key=$1`, [racing]);
    let timer;
    const pending = store.cleanup(options);
    const result = await Promise.race([pending, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("retention waited on a candidate instead of skipping it")), 3000);
    })]).finally(() => clearTimeout(timer));
    assert.equal(result.financing.candidates, 0);
    await blocker.query("COMMIT");
    assert.equal((await store.cleanup(options)).financing.candidates, 0);
    const row = (await query("SELECT data, auto_ingest_status FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [racing])).rows[0];
    assert.equal(row.auto_ingest_status, "queued");
    assert.equal(row.data.autoIngestDraftId, "new-draft");
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
  }
  writeStdout("PASS Chinese radar retention preserves drafts, recovery intents, checkpoints, job bindings, suppression and fresh rows; skips concurrent retry and retains spent budget ledgers");
}

module.exports = { verifyRadarRetention };
