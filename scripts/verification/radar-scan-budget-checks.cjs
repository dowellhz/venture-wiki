"use strict";
const assert = require("node:assert/strict");
const { radarScanTaskId } = require("../../shared/radar-scan-identity.js");

async function verifyScanBudget({ seed, query, modelBudgets, sessions, request }) {
  const jobId = "durable-scan-budget";
  await seed(jobId);
  await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [jobId]);
  await query("UPDATE wiki_jobs SET job_type='financing-radar-scan', status='running', lease_id='scan-first', lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [jobId]);
  const identity = { kind: "scan-job", taskId: radarScanTaskId(jobId), jobId, leaseId: "scan-first" };
  assert.equal((await modelBudgets.readRadarModelBudget({ ...identity, taskId: "forged-task" })).ok, false);
  const first = await sessions.open({ identity });
  assert.equal(first.ok, true);
  assert.equal((await first.budget.reserve(request)).ok, true);
  const saved = await modelBudgets.readRadarModelBudget(identity);
  const ownership = (await query("SELECT owner_id, owner_type FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${identity.taskId}`])).rows[0];
  assert.deepEqual(ownership, { owner_id: jobId, owner_type: "radar_scan" });
  await query("UPDATE wiki_jobs SET lease_id='scan-replacement' WHERE id=$1", [jobId]);
  assert.equal((await first.budget.settle({ reservationId: saved.checkpoint.calls[0].id, status: "succeeded", actualTokens: 1 })).ok, false);
  const nextIdentity = { ...identity, leaseId: "scan-replacement" };
  const resumed = await sessions.open({ identity: nextIdentity });
  assert.equal(resumed.ok, true);
  assert.equal((await resumed.budget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  const after = await modelBudgets.readRadarModelBudget(nextIdentity);
  assert.equal(after.revision, saved.revision);
  assert.equal(after.checkpoint.calls[0].status, "reserved");
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [jobId]);
  assert.equal((await modelBudgets.readRadarModelBudget(nextIdentity)).code, "JOB_EXECUTION_LEASE_LOST");
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '1 minute', job_type='ingest-materials' WHERE id=$1", [jobId]);
  assert.equal((await modelBudgets.readRadarModelBudget(nextIdentity)).ok, false);
}
module.exports = { verifyScanBudget };
