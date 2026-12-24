"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_JOB_LEASE_MS,
  DEFAULT_JOB_STALE_RUNNING_MS,
  MINIMUM_JOB_STALE_RUNNING_MS
} = require("../storage/jobs/job-lease-policy.js");

test("persisted job stale windows always outlive the execution lease", () => {
  assert.ok(MINIMUM_JOB_STALE_RUNNING_MS > DEFAULT_JOB_LEASE_MS);
  assert.ok(DEFAULT_JOB_STALE_RUNNING_MS >= MINIMUM_JOB_STALE_RUNNING_MS);
});
