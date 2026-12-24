"use strict";
const assert = require("node:assert/strict");

async function verifyScanProjectionRetry({ seed, query, candidateStore }) {
  const jobId = "partial-projection-retry";
  await seed(jobId);
  async function claim(attempt) {
    await query(`UPDATE wiki_jobs SET job_type='financing-radar-scan', status='running', lease_id=$2,
      lease_expires_at=clock_timestamp()+interval '1 minute',
      checkpoint=checkpoint || jsonb_build_object('scanExecution', jsonb_build_object('attempts', $3::integer))
      WHERE id=$1`, [jobId, `attempt-${attempt}`, attempt]);
    return { jobId, leaseId: `attempt-${attempt}` };
  }
  const run = { id: `financing_radar_run:${jobId}`, at: new Date().toISOString(), status: "failed",
    discoveryOutcome: "partial", executionAttempt: 1, failures: [{ stage: "rss", message: "unavailable" }] };
  const firstLease = await claim(1);
  assert.equal((await candidateStore.writeFinancingRadarScan({ executionLease: firstLease, run,
    candidates: [{ storageKey: "partial-first", companyName: "保留公司" }] })).inserted, 1);
  assert.equal((await candidateStore.writeFinancingRadarScan({ executionLease: firstLease, run: { ...run, status: "succeeded" },
    candidates: [{ storageKey: "same-attempt-replay" }] })).replayed, true);
  const secondLease = await claim(2);
  assert.equal((await candidateStore.writeFinancingRadarScan({ executionLease: firstLease, run })).code, "RADAR_SCAN_EXECUTION_LOST");
  assert.equal((await candidateStore.writeFinancingRadarScan({ executionLease: secondLease, run: { ...run, executionAttempt: 3 } })).code, "RADAR_SCAN_EXECUTION_LOST");
  const success = { ...run, status: "succeeded", discoveryOutcome: "succeeded", executionAttempt: 2, failures: [] };
  assert.equal((await candidateStore.writeFinancingRadarScan({ executionLease: secondLease, run: success,
    candidates: [{ storageKey: "partial-recovered", companyName: "补回公司" }] })).inserted, 1);
  const saved = (await query("SELECT data FROM wiki_financing_radar_runs WHERE run_key=$1", [run.id])).rows[0].data;
  assert.equal(saved.executionAttempt, 2);
  assert.equal(saved.status, "succeeded");
  assert.equal(saved.attemptHistory.length, 1);
  assert.deepEqual(saved.attemptHistory[0].failures, run.failures);
  const thirdLease = await claim(3);
  assert.equal((await candidateStore.writeFinancingRadarScan({ executionLease: thirdLease,
    run: { ...run, executionAttempt: 3 }, candidates: [{ storageKey: "success-regression" }] })).replayed, true);
  assert.deepEqual((await query("SELECT data FROM wiki_financing_radar_runs WHERE run_key=$1", [run.id])).rows[0].data, saved);
  const keys = (await query("SELECT candidate_key FROM wiki_financing_radar_candidates WHERE candidate_key=ANY($1::text[]) ORDER BY candidate_key", [
    ["partial-first", "partial-recovered", "same-attempt-replay", "success-regression"]
  ])).rows.map(row => row.candidate_key);
  assert.deepEqual(keys, ["partial-first", "partial-recovered"]);
}
module.exports = { verifyScanProjectionRetry };
