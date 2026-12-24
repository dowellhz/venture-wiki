const test = require("node:test");
const assert = require("node:assert/strict");

const {
  hasPendingForegroundJob,
  isJobOverdue,
  selectIdleAwareJobTypes
} = require("../storage/jobs/job-scheduling-policy.js");

const JOB_TYPES = ["ingest-materials", "person-ceo-enrichment", "material-vector-index"];

test("job scheduling policy defers idle-only jobs while foreground jobs are queued", () => {
  const jobs = [{
    id: "job_report",
    type: "ingest-materials",
    status: "queued",
    payload: { entryType: "行业" }
  }, {
    id: "job_vector",
    type: "material-vector-index",
    status: "queued"
  }];

  assert.equal(hasPendingForegroundJob(jobs, {
    jobTypes: JOB_TYPES,
    idleOnlyTypes: ["material-vector-index"]
  }), true);
  assert.deepEqual(selectIdleAwareJobTypes({
    jobs,
    jobTypes: JOB_TYPES,
    idleOnlyTypes: ["material-vector-index"]
  }), ["ingest-materials", "person-ceo-enrichment"]);
});

test("job scheduling policy admits an idle-only type after its bounded wait", () => {
  const jobs = [{
    id: "job_company",
    type: "ingest-materials",
    status: "queued",
    startedAt: "2026-07-21T06:00:00.000Z"
  }, {
    id: "job_cleanup",
    type: "source-vector-cleanup",
    status: "queued",
    startedAt: "2026-07-21T06:01:00.000Z"
  }, {
    id: "job_vector",
    type: "material-vector-index",
    status: "queued",
    startedAt: "2026-07-21T06:01:00.000Z"
  }];
  const jobTypes = [...JOB_TYPES, "source-vector-cleanup"];
  const selected = selectIdleAwareJobTypes({
    jobs,
    jobTypes,
    idleOnlyTypes: ["material-vector-index", "source-vector-cleanup"],
    maxWaitMsByType: { "source-vector-cleanup": 2 * 60 * 1000 },
    nowMs: Date.parse("2026-07-21T06:03:00.000Z")
  });

  assert.equal(selected.includes("source-vector-cleanup"), true);
  assert.equal(selected.includes("material-vector-index"), false);
  assert.equal(isJobOverdue(jobs[1], {
    maxWaitMs: 2 * 60 * 1000,
    nowMs: Date.parse("2026-07-21T06:03:00.000Z")
  }), true);
});

test("job scheduling policy admits at most one overdue idle family beside foreground work", () => {
  const jobs = [{
    id: "job_ingest",
    type: "ingest-materials",
    status: "queued",
    createdAt: "2026-08-17T00:02:50.000Z"
  }, {
    id: "job_cleanup",
    type: "source-vector-cleanup",
    status: "queued",
    createdAt: "2026-08-17T00:00:00.000Z"
  }, {
    id: "job_remediation",
    type: "company-profile-remediation",
    status: "queued",
    createdAt: "2026-08-17T00:00:00.000Z"
  }];
  const jobTypes = ["ingest-materials", "source-vector-cleanup", "company-profile-remediation"];
  const options = {
    jobs,
    jobTypes,
    idleOnlyTypes: ["source-vector-cleanup", "company-profile-remediation"],
    maxWaitMsByType: {
      "source-vector-cleanup": 120000,
      "company-profile-remediation": 120000
    },
    nowMs: Date.parse("2026-08-17T00:03:00.000Z")
  };

  assert.deepEqual(selectIdleAwareJobTypes(options), ["ingest-materials", "source-vector-cleanup"]);
  assert.deepEqual(selectIdleAwareJobTypes({ ...options, overdueTypeOffset: 1 }), [
    "ingest-materials",
    "company-profile-remediation"
  ]);
});

test("job scheduling policy defers idle-only jobs while foreground jobs are running", () => {
  const jobs = [{
    id: "job_company",
    type: "ingest-materials",
    status: "running"
  }, {
    id: "job_vector",
    type: "material-vector-index",
    status: "queued"
  }];

  assert.deepEqual(selectIdleAwareJobTypes({
    jobs,
    jobTypes: JOB_TYPES,
    idleOnlyTypes: ["material-vector-index"]
  }), ["ingest-materials", "person-ceo-enrichment"]);
});

test("job scheduling policy allows idle-only jobs when no foreground job is pending", () => {
  const jobs = [{
    id: "job_company_done",
    type: "ingest-materials",
    status: "completed"
  }, {
    id: "job_vector",
    type: "material-vector-index",
    status: "queued"
  }];

  assert.deepEqual(selectIdleAwareJobTypes({
    jobs,
    jobTypes: JOB_TYPES,
    idleOnlyTypes: ["material-vector-index"]
  }), JOB_TYPES);
});

test("job scheduling policy ignores unrelated queued jobs", () => {
  const jobs = [{
    id: "job_other",
    type: "weekly-report",
    status: "queued"
  }, {
    id: "job_vector",
    type: "material-vector-index",
    status: "queued"
  }];

  assert.equal(hasPendingForegroundJob(jobs, {
    jobTypes: JOB_TYPES,
    idleOnlyTypes: ["material-vector-index"]
  }), false);
  assert.deepEqual(selectIdleAwareJobTypes({
    jobs,
    jobTypes: JOB_TYPES,
    idleOnlyTypes: ["material-vector-index"]
  }), JOB_TYPES);
});


test("retry cooldown neither blocks idle work nor consumes its bounded waiting allowance", () => {
  const due = Date.parse("2026-09-29T01:00:00.000Z");
  const foreground = { id: "fg", type: "ingest-materials", status: "queued", createdAt: "2026-09-28T00:00:00.000Z",
    payload: { notBefore: new Date(due).toISOString() } };
  const repair = { ...foreground, id: "repair", type: "material-vector-index" };
  const options = { jobs: [foreground, repair], jobTypes: JOB_TYPES, idleOnlyTypes: [repair.type],
    maxWaitMsByType: { [repair.type]: 300000 }, nowMs: due - 1 };
  assert.equal(hasPendingForegroundJob([foreground], options), false);
  assert.deepEqual(selectIdleAwareJobTypes(options), JOB_TYPES);
  assert.equal(isJobOverdue(repair, { nowMs: due, maxWaitMs: 300000 }), false);
  assert.equal(isJobOverdue(repair, { nowMs: due + 299999, maxWaitMs: 300000 }), false);
  assert.equal(isJobOverdue(repair, { nowMs: due + 300000, maxWaitMs: 300000 }), true);
  assert.equal(hasPendingForegroundJob([{ ...foreground, status: "running" }], options), true);
  assert.equal(hasPendingForegroundJob([foreground], { ...options, nowMs: due }), true);
});
