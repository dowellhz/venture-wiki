"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  checkWorkerJobAcceptance
} = require("../scripts/worker-job-acceptance-service.js");

test("worker job acceptance rejects contract failures and stale publication jobs", async () => {
  const responses = [
    { rows: [{ job_type: "web-corpus-frontier", error: "writeEntry or updateAutoRemediationState is required", count: 2 }] },
    { rows: [{ job_type: "entry-publication-effects", status: "queued", count: 1 }] },
    { rows: [{ id: "job_publication_1", updated_at: "2026-10-08T00:00:00.000Z" }] }
  ];
  const result = await checkWorkerJobAcceptance({
    query: async () => responses.shift(),
    since: "2026-10-08T00:00:00.000Z",
    now: "2026-10-08T00:10:00.000Z"
  });

  assert.equal(result.ok, false);
  assert.equal(result.contractFailures.length, 1);
  assert.equal(result.unregisteredActive.length, 0);
  assert.equal(result.stalePublicationJobs.length, 1);
});

test("worker job acceptance reports ordinary crawl failures without blocking deployment", async () => {
  const responses = [
    { rows: [{ job_type: "web-corpus-frontier", error: "HTTP 403", count: 3 }] },
    { rows: [{ job_type: "web-corpus-frontier", status: "running", count: 1 }] },
    { rows: [] }
  ];
  const result = await checkWorkerJobAcceptance({
    query: async () => responses.shift(),
    since: "2026-10-08T00:00:00.000Z",
    now: "2026-10-08T00:01:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.failedJobs.length, 1);
});

test("worker job acceptance rejects newly active jobs without a runtime owner", async () => {
  const responses = [
    { rows: [] },
    { rows: [{ job_type: "unknown-background-job", status: "queued", count: 1 }] },
    { rows: [] }
  ];
  const result = await checkWorkerJobAcceptance({
    query: async () => responses.shift(),
    since: "2026-10-08T00:00:00.000Z",
    now: "2026-10-08T00:01:00.000Z"
  });

  assert.equal(result.ok, false);
  assert.equal(result.unregisteredActive[0].job_type, "unknown-background-job");
});
