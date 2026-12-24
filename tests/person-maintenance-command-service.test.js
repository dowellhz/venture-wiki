"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildEntryChanges,
  buildLowCoverageJobChanges,
  createPersonMaintenanceCommandService
} = require("../person/services/person-maintenance-command-service.js");

test("person maintenance change builders preserve snapshot revisions and ignore unchanged records", () => {
  const baselineEntries = [{ id: "person_1", type: "人物", title: "Before", entryRevision: 4 }];
  assert.deepEqual(buildEntryChanges([
    { id: "person_1", type: "人物", title: "Before", entryRevision: 4 },
    { id: "person_2", type: "人物", title: "New" }
  ], baselineEntries), [{ entry: { id: "person_2", type: "人物", title: "New" }, expectedRevision: null }]);
  assert.deepEqual(buildEntryChanges([
    { id: "person_1", type: "人物", title: "After", entryRevision: 4 }
  ], baselineEntries), [{ entry: { id: "person_1", type: "人物", title: "After", entryRevision: 4 }, expectedRevision: 4 }]);

  const before = [{ id: "job_1", version: 7, result: { facts: 1 } }];
  const changes = buildLowCoverageJobChanges([
    { id: "job_1", version: 7, result: { facts: 1, lowCoverage: true, coverageStatus: "low_coverage" } },
    { id: "job_2", version: 1, result: { facts: 0, lowCoverage: true, coverageStatus: "low_coverage" } }
  ], before);
  assert.deepEqual(changes.map(change => [change.job.id, change.expectedVersion, change.expectedFacts]), [["job_1", 7, 1]]);
});

test("person maintenance command batches writes and reports committed progress on a later conflict", async () => {
  const calls = [];
  const repository = { commitPersonMaintenanceBatch: async batch => {
    calls.push(batch);
    if (calls.length === 2) return { ok: false, error: "changed", code: "PERSON_MAINTENANCE_ENTRY_CONFLICT", retryable: true };
    return { ok: true, entries: batch.entries.length, jobs: batch.jobs.length };
  } };
  const service = createPersonMaintenanceCommandService({ repository, batchSize: 2 });
  await assert.rejects(
    () => service.commitChanges({
      entryChanges: [1, 2, 3].map(id => ({ entry: { id: `person_${id}` }, expectedRevision: id })),
      jobChanges: [1, 2, 3].map(id => ({ job: { id: `job_${id}` }, expectedVersion: id, expectedFacts: id }))
    }),
    error => error.code === "PERSON_MAINTENANCE_ENTRY_CONFLICT"
      && error.retryable === true
      && error.committedEntries === 2
      && error.committedJobs === 2
      && error.failedBatch === 2
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => [call.entries.length, call.jobs.length]), [[2, 2], [1, 1]]);
});
