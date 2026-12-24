"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { planBackupRetention } = require("../ops/retention-policy.js");
const { parseBackupTimestamp } = require("../ops/backup-artifact-catalog.js");

test("backup retention keeps latest daily weekly and monthly restore points", () => {
  const catalog = {
    restorePoints: [
      point("20260730-120000"),
      point("20260729-120000"),
      point("20260725-120000"),
      point("20260720-120000"),
      point("20260710-120000"),
      point("20260615-120000"),
      point("20260301-120000")
    ],
    fileSnapshots: [],
    unknown: []
  };

  const plan = planBackupRetention(catalog, { now: parseBackupTimestamp("20260731-120000") });

  assert.deepEqual(plan.kept.map((item) => item.timestamp), [
    "20260730-120000",
    "20260729-120000",
    "20260725-120000",
    "20260720-120000",
    "20260710-120000",
    "20260615-120000"
  ]);
  assert.deepEqual(plan.deleteCandidates.map((item) => item.timestamp), ["20260301-120000"]);
});

test("backup retention blocks incomplete and unknown artifacts", () => {
  const incomplete = { ...point("20260101-120000"), complete: false };
  const plan = planBackupRetention({
    restorePoints: [incomplete],
    fileSnapshots: [],
    unknown: [{ name: "mystery", reason: "unknown_artifact" }]
  }, { now: parseBackupTimestamp("20260731-120000") });

  assert.equal(plan.deleteCandidates.length, 0);
  assert.deepEqual(plan.blocked.map((item) => item.reasons[0]), ["unknown_artifact", "incomplete_restore_point"]);
});

test("backup retention keeps recent and latest file snapshots", () => {
  const plan = planBackupRetention({
    restorePoints: [],
    fileSnapshots: [
      snapshot("20260730-120000"),
      snapshot("20260729-120000"),
      snapshot("20260728-120000"),
      snapshot("20260701-120000")
    ],
    unknown: []
  }, { now: parseBackupTimestamp("20260731-120000") });

  assert.equal(plan.kept.length, 3);
  assert.deepEqual(plan.deleteCandidates.map((item) => item.timestamp), ["20260701-120000"]);
});

function point(timestamp) {
  return {
    id: `postgres:${timestamp}`,
    kind: "postgres",
    timestamp,
    timestampMs: parseBackupTimestamp(timestamp),
    complete: true,
    files: [{ name: `${timestamp}.dump`, path: `/backup/${timestamp}.dump` }],
    totalBytes: 100
  };
}

function snapshot(timestamp) {
  return {
    id: `files:${timestamp}`,
    kind: "files",
    timestamp,
    timestampMs: parseBackupTimestamp(timestamp),
    complete: true,
    files: [{ name: `${timestamp}.tar.gz`, path: `/backup/${timestamp}.tar.gz` }],
    totalBytes: 50
  };
}
