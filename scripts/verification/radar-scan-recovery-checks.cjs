"use strict";
const assert = require("node:assert/strict");
const { decideScanExecution } = require("../../radar-company/financing-radar-scan-recovery-policy.js");
const { radarScanTaskId } = require("../../shared/radar-scan-identity.js");
async function verifyScanRecovery({ jobs, query, sessions, request }) {
  await query("UPDATE wiki_jobs SET status='completed' WHERE job_type='financing-radar-scan'");
  const id = "recoverable-scan";
  await jobs.enqueueRadarScanJob({ id, type: "financing-radar-scan", status: "queued", checkpoint: { original: "retained" } });
  assert.equal(await jobs.claimJob(id, { leaseId: "generic-claim", leaseDurationMs: 60000 }), null);
  const claims = await Promise.all(Array.from({ length: 8 }, (_, index) => jobs.claimRadarScanJob({
    leaseId: `scan-owner-${index}`, leaseDurationMs: 60000, decideExecution: decideScanExecution
  })));
  assert.equal(claims.filter(result => result.claimed).length, 1);
  let current = claims.find(result => result.claimed).job;
  assert.equal(current.checkpoint.scanExecution.attempts, 1);
  const identity = leaseId => ({ kind: "scan-job", taskId: radarScanTaskId(id), jobId: id, leaseId });
  const budget = await sessions.open({ identity: identity(current.leaseId) });
  assert.equal((await budget.budget.reserve(request)).ok, true);
  const revision = "e".repeat(64);
  const artifact = { candidates: [{ companyName: "恢复产物" }] };
  assert.equal((await jobs.saveRadarScanArtifact({ jobId: id, leaseId: current.leaseId }, { revision, artifact })).ok, true);
  for (let attempt = 2; attempt <= 3; attempt++) {
    await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
    assert.equal(await jobs.requeueJob(id), null);
    assert.equal(await jobs.claimJob(id, { leaseId: "generic-recovery" }), null);
    const resumed = await jobs.claimRadarScanJob({ leaseId: `replacement-${attempt}`, leaseDurationMs: 60000, decideExecution: decideScanExecution });
    assert.equal(resumed.claimed, true);
    current = resumed.job;
    assert.equal(current.id, id);
    assert.equal(current.checkpoint.scanExecution.attempts, attempt);
    assert.deepEqual(current.checkpoint.radarScanArtifacts[revision], artifact);
    assert.equal(current.checkpoint.original, "retained");
    const opened = await sessions.open({ identity: identity(current.leaseId) });
    assert.equal((await opened.budget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  }
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
  const stopped = await jobs.claimRadarScanJob({ leaseId: "must-not-run", leaseDurationMs: 60000, decideExecution: decideScanExecution });
  assert.equal(stopped.exhausted, true);
  assert.equal(stopped.job.status, "failed");
  assert.equal(stopped.job.leaseId, "");
  assert.deepEqual(stopped.job.checkpoint.radarScanArtifacts[revision], artifact);
  assert.equal((await jobs.claimRadarScanJob({ leaseId: "next-poll", leaseDurationMs: 60000, decideExecution: decideScanExecution })).claimed, false);
  const before = (await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0];
  for (const type of ["financing-radar-scan", "ingest-materials"]) {
    assert.equal((await jobs.upsertJob({ ...stopped.job, type, status: "queued", checkpoint: {} }, { allowFailedRetry: true })).conflict, true);
  }
  assert.deepEqual((await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0], before);
  assert.equal((await jobs.upsertJob({ id: "generic-scan-insert", type: "financing-radar-scan", status: "queued" })).conflict, true);
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE id='generic-scan-insert'")).rowCount, 0);
  await jobs.enqueueRadarScanJob({ id: "scan-cancel-check", type: "financing-radar-scan", status: "queued" });
  await jobs.cancelJobsByIds(["scan-cancel-check"], { expectedStatuses: ["queued"], message: "explicit cancellation" });
  assert.equal((await query("SELECT status FROM wiki_jobs WHERE id='scan-cancel-check'")).rows[0].status, "cancelled");
}
module.exports = { verifyScanRecovery };
