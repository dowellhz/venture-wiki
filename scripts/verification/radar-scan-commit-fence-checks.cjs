"use strict";
const assert = require("node:assert/strict");
async function verifyScanCommitFences({ seed, query, candidateStore }) {
  for (const mode of ["expired", "during-write"]) {
    const jobId = `scan-fence-${mode}`;
    const candidateKey = `new-${jobId}`;
    await seed(jobId);
    await query("UPDATE wiki_jobs SET job_type='financing-radar-scan', status='running', lease_id='scan-fence', lease_expires_at=clock_timestamp()+interval '1 second' WHERE id=$1", [jobId]);
    if (mode === "expired") await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [jobId]);
    if (mode === "during-write") {
      await query(`CREATE FUNCTION delay_scan_fence() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.candidate_key='new-scan-fence-during-write' THEN PERFORM pg_sleep(1.2); END IF; RETURN NEW; END $$`);
      await query("CREATE TRIGGER delay_scan_fence BEFORE INSERT ON wiki_financing_radar_candidates FOR EACH ROW EXECUTE FUNCTION delay_scan_fence()");
    }
    const before = (await query("SELECT value FROM wiki_app_state WHERE key='financingRadar'")).rows[0].value;
    const run = { id: `financing_radar_run:${jobId}`, status: "succeeded", at: new Date().toISOString() };
    try {
      const result = await candidateStore.writeFinancingRadarScan({ run,
        executionLease: { jobId, leaseId: "scan-fence" }, candidates: [{ storageKey: candidateKey, companyName: "不可提交" }] });
      assert.equal(result.code, "RADAR_SCAN_EXECUTION_LOST");
      assert.equal((await query("SELECT count(*)::int AS count FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [candidateKey])).rows[0].count, 0);
      assert.equal((await query("SELECT count(*)::int AS count FROM wiki_financing_radar_runs WHERE run_key=$1", [run.id])).rows[0].count, 0);
      assert.deepEqual((await query("SELECT value FROM wiki_app_state WHERE key='financingRadar'")).rows[0].value, before);
      assert.equal((await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [jobId])).rows[0].checkpoint.draftId, `draft-${jobId}`);
    } finally {
      if (mode === "during-write") {
        await query("DROP TRIGGER delay_scan_fence ON wiki_financing_radar_candidates");
        await query("DROP FUNCTION delay_scan_fence()");
      }
    }
  }
}
module.exports = { verifyScanCommitFences };
