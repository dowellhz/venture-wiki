"use strict";
const assert = require("node:assert/strict");

async function verifyScanQueue({ jobs, query }) {
  // The verification schema is disposable; isolate this scenario from earlier scan fixtures.
  await query("UPDATE wiki_jobs SET status='completed' WHERE job_type='financing-radar-scan'");
  const makeJob = id => ({ id, type: "financing-radar-scan", status: "queued", payload: { reason: "interval" },
    checkpoint: { step: "queued", retryCount: 0 }, progress: { stage: "queued" } });
  const results = await Promise.all(Array.from({ length: 12 }, (_, index) => jobs.enqueueRadarScanJob(makeJob(`concurrent-scan-${index}`))));
  assert.equal(results.every(result => result.ok), true);
  assert.equal(results.filter(result => !result.duplicate).length, 1);
  const ids = new Set(results.map(result => result.job.id));
  assert.equal(ids.size, 1);
  const [id] = ids;
  const count = await query("SELECT count(*)::int AS count FROM wiki_jobs WHERE job_type='financing-radar-scan' AND status IN ('queued', 'running')");
  assert.equal(count.rows[0].count, 1);
  await query("UPDATE wiki_jobs SET status='running', lease_id='active-scan', lease_expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1", [id]);
  const duplicate = await jobs.enqueueRadarScanJob(makeJob("must-not-be-inserted"));
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.job.id, id);
  await query("UPDATE wiki_jobs SET status='completed' WHERE id=$1", [id]);
  assert.equal((await jobs.enqueueRadarScanJob(makeJob(id))).code, "RADAR_SCAN_ID_CONFLICT");
  const next = await jobs.enqueueRadarScanJob(makeJob("next-legitimate-scan"));
  assert.equal(next.duplicate, false);
  assert.equal(next.job.status, "queued");
}
module.exports = { verifyScanQueue };
