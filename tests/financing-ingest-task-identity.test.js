"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveFinancingIngestTaskIdentity } = require("../radar-company/financing-ingest-task-identity.js");
const { mergeCandidates } = require("../radar-company/auto-ingest-candidate-utils.js");
const { normalizeIngestJobPayload } = require("../ingest/ingest-job-protocol.js");

test("business identity is independent of job retry, corrected name, and input changes", () => {
  const candidate = { storageKey: "immutable-row", companyName: "Old", autoIngestJobId: "job1" };
  const first = resolveFinancingIngestTaskIdentity(candidate);
  const second = resolveFinancingIngestTaskIdentity({ ...candidate, companyName: "Corrected",
    sourceText: "new evidence", autoIngestJobId: "job2" });
  assert.equal(first.ok, true);
  assert.equal(second.taskId, first.taskId);
  assert.notEqual(resolveFinancingIngestTaskIdentity({ storageKey: "other" }).taskId, first.taskId);
});

test("persisted task identity survives changes to a legacy candidate locator", () => {
  const first = resolveFinancingIngestTaskIdentity({ companyName: "Old", sourceUrl: "https://old.test" });
  const next = resolveFinancingIngestTaskIdentity({ companyName: "Corrected", storageKey: "new-locator",
    autoIngestTaskId: first.taskId });
  assert.equal(next.taskId, first.taskId);
  assert.notEqual(resolveFinancingIngestTaskIdentity({ id: "a" }).taskId, resolveFinancingIngestTaskIdentity({ id: "b" }).taskId);
});

test("corrupt or missing task identity is not silently reset", () => {
  assert.equal(resolveFinancingIngestTaskIdentity({}).ok, false);
  for (const autoIngestTaskId of [false, 12, {}, "unknown-history"]) {
    assert.equal(resolveFinancingIngestTaskIdentity({ storageKey: "row", autoIngestTaskId }).code, "RADAR_TASK_IDENTITY_INVALID");
  }
});

test("rediscovery preserves established task identity and payload normalization preserves attempt linkage", () => {
  const original = { companyName: "Example", financingDate: "2026-09-28", round: "A", sourceUrl: "https://example.test" };
  const { taskId } = resolveFinancingIngestTaskIdentity(original);
  const merged = mergeCandidates([{ ...original, autoIngestTaskId: "replacement" }],
    [{ ...original, autoIngestTaskId: taskId }], 10);
  assert.equal(merged[0].autoIngestTaskId, taskId);
  const radarTask = { version: 1, taskId, candidateKey: "row", attemptId: "job2" };
  assert.deepEqual(normalizeIngestJobPayload({ jobId: "job2", radarTask }).radarTask, radarTask);
});
