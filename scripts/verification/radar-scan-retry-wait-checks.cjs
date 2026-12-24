"use strict";
const assert = require("node:assert/strict");
const { createFinancingRadarScanJobService } = require("../../radar-company/financing-radar-scan-job-service.js");
const { decideScanRetry } = require("../../radar-company/financing-radar-scan-retry-policy.js");
const { radarScanTaskId } = require("../../shared/radar-scan-identity.js");

async function verifyScanRetryWait({ jobs, query, sessions, request }) {
  await query("UPDATE wiki_jobs SET status='completed' WHERE job_type='financing-radar-scan'");
  const id = "scan-retry-wait";
  const service = () => createFinancingRadarScanJobService({ jobStore: jobs, id: () => id });
  const failure = { ok: false, code: "RADAR_SCAN_PARTIAL", error: "RSS unavailable", found: 1,
    failures: [{ stage: "rss", code: "RADAR_SCAN_SOURCE_FAILED", message: "temporary failure" }] };
  await service().enqueue();
  let oldLease;
  const waiting = await service().consumeOne(async job => {
    oldLease = job.leaseId;
    const budget = await sessions.open({ identity: { kind: "scan-job", taskId: radarScanTaskId(id), jobId: id, leaseId: job.leaseId } });
    assert.equal((await budget.budget.reserve(request)).ok, true);
    assert.equal((await jobs.saveRadarScanArtifact({ jobId: id, leaseId: job.leaseId }, {
      revision: "a".repeat(64), artifact: { version: 1, candidates: [{ companyName: "保留产出" }] }
    })).ok, true);
    return failure;
  });
  assert.equal(waiting.status, "queued");
  assert.equal(waiting.outcome, "retry_waiting");
  assert.equal(waiting.checkpoint.scanExecution.attempts, 1);
  assert.equal(waiting.checkpoint.scanRetry.history.length, 1);
  assert.deepEqual(waiting.result, failure);
  assert.equal((await service().enqueue()).duplicate, true);
  assert.equal(await service().consumeOne(() => assert.fail("wait is not due")), null);
  assert.equal((await jobs.deferRadarScanJob({ jobId: id, leaseId: oldLease }, { code: "RADAR_SCAN_BUSY" }, { decideRetry: decideScanRetry })).ok, false);
  const due = () => query(`UPDATE wiki_jobs SET checkpoint=jsonb_set(checkpoint,
    '{scanRetry,nextAttemptAt}', to_jsonb((clock_timestamp()-interval '1 second')::text)) WHERE id=$1`, [id]);
  await due();
  const second = await service().consumeOne(async job => {
    assert.notEqual(job.leaseId, oldLease);
    assert.equal(job.checkpoint.scanExecution.attempts, 2);
    assert.equal(Object.values(job.checkpoint.radarScanArtifacts)[0].candidates[0].companyName, "保留产出");
    const budget = await sessions.open({ identity: { kind: "scan-job", taskId: radarScanTaskId(id), jobId: id, leaseId: job.leaseId } });
    assert.equal((await budget.budget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
    throw Object.assign(new Error("budget connection temporarily unavailable"), { code: "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE" });
  });
  assert.equal(second.status, "queued");
  assert.equal(second.checkpoint.scanRetry.history.length, 2);
  assert.deepEqual(second.result, failure, "budget preparation outage must not erase earlier partial scan output");
  assert.equal(second.checkpoint.scanRetry.history[1].code, "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE");
  await due();
  await assert.rejects(service().consumeOne(async job => {
    assert.equal(job.checkpoint.scanExecution.attempts, 3);
    return failure;
  }), { code: "RADAR_SCAN_PARTIAL" });
  const stopped = (await jobs.readJobSummaries({ ids: [id] }))[0];
  assert.equal(stopped.status, "failed");
  assert.equal(stopped.checkpoint.scanExecution.attempts, 3);
  assert.equal(stopped.checkpoint.scanRetry.history.length, 2);
  assert.match(stopped.result.retryStopReason, /耗尽/);
  assert.equal(await service().consumeOne(() => assert.fail("exhausted")), null);

  const malformedId = "scan-retry-malformed";
  const malformed = () => createFinancingRadarScanJobService({ jobStore: jobs, id: () => malformedId });
  assert.equal((await malformed().enqueue()).jobId, malformedId);
  await query(`UPDATE wiki_jobs SET checkpoint=$2::jsonb WHERE id=$1`, [malformedId, JSON.stringify({
    scanExecution: { version: 1, attempts: 1, startedAt: new Date().toISOString() },
    scanRetry: { version: 1, nextAttemptAt: "not-a-timestamp", history: [] }
  })]);
  const rejected = await malformed().consumeOne(() => assert.fail("malformed retry must not execute"));
  assert.equal(rejected.status, "failed");
  assert.equal(rejected.checkpoint.scanExecution.exhausted, true);

  const followingId = "scan-after-malformed-retry";
  const following = () => createFinancingRadarScanJobService({ jobStore: jobs, id: () => followingId });
  assert.equal((await following().enqueue()).jobId, followingId);
  const completed = await following().consumeOne(async () => ({ ok: true, candidates: [] }));
  assert.equal(completed.status, "completed");
}
module.exports = { verifyScanRetryWait };
