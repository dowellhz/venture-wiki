const test = require("node:test");
const assert = require("node:assert/strict");
const {
  LEGACY_JOB_CODES,
  normalizeLegacyJobState
} = require("../storage/jobs/legacy-job-state-normalizer.js");

test("legacy job state normalizer plans missing job upserts and clears legacy jobs", () => {
  const legacyJob = { id: "job1", status: "queued" };
  const result = normalizeLegacyJobState({
    legacyJobs: [legacyJob],
    jobs: []
  });

  assert.deepEqual(result.patch.jobsToUpsert, [legacyJob]);
  assert.equal(result.patch.clearLegacyJobs, true);
  assert.equal(result.repairs.some((repair) => repair.code === LEGACY_JOB_CODES.APP_STATE_JOBS_PRESENT), true);
  assert.equal(result.repairs.some((repair) => repair.code === LEGACY_JOB_CODES.JOB_TABLE_MISSING_LEGACY_JOB), true);
  assert.deepEqual(result.issues, []);
});

test("legacy job state normalizer blocks invalid payload and duplicates", () => {
  const invalid = normalizeLegacyJobState({ legacyJobs: "bad", jobs: [] });
  assert.equal(invalid.issues[0].code, LEGACY_JOB_CODES.JOB_PAYLOAD_INVALID);
  assert.equal(invalid.patch.clearLegacyJobs, undefined);

  const duplicate = normalizeLegacyJobState({
    legacyJobs: [{ id: "job1" }, { id: "job1" }],
    jobs: []
  });
  assert.equal(duplicate.issues[0].code, LEGACY_JOB_CODES.JOB_DUPLICATE_ID);
  assert.equal(duplicate.patch.clearLegacyJobs, undefined);
});

test("legacy job state normalizer noops empty legacy jobs", () => {
  const result = normalizeLegacyJobState({ legacyJobs: [], jobs: [] });

  assert.deepEqual(result.value, { legacyJobs: [], jobsToUpsert: [] });
  assert.deepEqual(result.patch, {});
  assert.deepEqual(result.repairs, []);
});
