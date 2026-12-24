"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildHistoricalAttemptGrant, inspectHistoricalAttemptGrant } = require("../radar-company/financing-historical-attempt-grant.js");
const { inspectFinancingIngestAttemptBudget } = require("../radar-company/financing-ingest-attempt-budget.js");
const { createRadarAutoIngestFailureService } = require("../radar-company/financing-auto-ingest-failure-service.js");
const candidate = () => ({ id: "candidate", storageKey: "key", autoIngestStatus: "failed", autoIngestAttempts: 2,
  autoIngestDraftId: "draft", workflow: { stage: "terminal_failed", outcome: "failed", blockingCode: "queue-stalled" } });
const request = () => ({ snapshotHash: "a".repeat(64), evidence: "cohort/report/candidate", actor: "operator", nowMs: Date.now() });

test("one historical opportunity preserves consumed attempts and is spent by failure handling", async () => {
  const item = candidate();
  const result = buildHistoricalAttemptGrant(item, request());
  assert.equal(result.ok, true);
  Object.assign(item, result.patch);
  assert.equal(item.autoIngestAttempts, 2);
  assert.equal(item.autoIngestDraftId, "draft");
  assert.equal(inspectFinancingIngestAttemptBudget(item, { autoIngestMaxAttempts: 999 }).maxAttempts, 3);
  const service = createRadarAutoIngestFailureService({ markCandidateAutoIngest: async (_, patch) => Object.assign(item, patch) });
  await service.scheduleCandidateAutoIngestRetry(item, "generation failed", { autoIngestMaxAttempts: 999 });
  assert.equal(item.autoIngestAttempts, 3);
  assert.equal(item.autoIngestStatus, "failed");
  assert.equal(inspectFinancingIngestAttemptBudget(item, { autoIngestMaxAttempts: 999 }).ok, false);
  assert.equal(buildHistoricalAttemptGrant(item, request()).code, "RADAR_HISTORICAL_GRANT_EXISTS");
});

test("expired, changed identity, lowered history and malformed grants fail closed", () => {
  const item = { ...candidate(), ...buildHistoricalAttemptGrant(candidate(), { ...request(), nowMs: Date.now() - 86400001 }).patch };
  assert.equal(inspectFinancingIngestAttemptBudget(item).code, "RADAR_HISTORICAL_GRANT_EXPIRED");
  for (const changed of [{ ...item, autoIngestAttempts: 0 }, { ...item, autoIngestAttempts: undefined }, { ...item, autoIngestTaskId: "invalid" },
    { ...item, autoIngestHistoricalGrant: null }]) assert.equal(inspectHistoricalAttemptGrant(changed).ok, false);
});

test("published, bound, suppressed or unrelated failures cannot get this grant", () => {
  for (const patch of [{ autoIngestJobId: "job" }, { autoIngestSuppression: { blocked: true } }, { entryId: "entry" }, { autoIngestStatus: "succeeded" },
    { workflow: { blockingCode: "quality" } }]) {
    assert.equal(buildHistoricalAttemptGrant({ ...candidate(), ...patch }, request()).ok, false);
  }
});


test("expired grant becomes a visible budget wait without incrementing historical attempts", async () => {
 for (const status of ["retrying", ""]) {
  const item = { ...candidate(), ...buildHistoricalAttemptGrant(candidate(), { ...request(), nowMs: Date.now() - 86400001 }).patch,
    autoIngestStatus: status, autoIngestNextRetryAt: "2099-01-01T00:00:00Z" };
  const service = createRadarAutoIngestFailureService({ markCandidateAutoIngest: async (_, patch) => Object.assign(item, patch),
    audit: { record: async () => {} } });
  await service.finalizeNonRetryableAutoIngestFailures({ financingRadar: { candidates: [item] } }, {});
  assert.equal(item.autoIngestDisposition, "budget-waiting");
  assert.equal(item.autoIngestAttempts, 2);
  assert.equal(item.workflow.blockingCode, "RADAR_HISTORICAL_GRANT_EXPIRED");
 }
});
