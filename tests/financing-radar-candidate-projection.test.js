"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  financingRadarCandidateNextAction,
  financingRadarCandidateUpdatedAt,
  financingRadarCandidateWorkGuard
} = require("../storage/postgres/radar/financing-radar-candidate-projection.js");

test("financing radar candidate projection preserves terminal and explicit next actions", () => {
  assert.equal(financingRadarCandidateNextAction({ workflow: { outcome: "failed" } }), "");
  assert.equal(financingRadarCandidateNextAction({ workflow: { nextAction: " retry_ingest " } }), "retry_ingest");
  assert.equal(financingRadarCandidateNextAction({}), "evaluate_evidence");
});

test("financing radar candidate projection selects the latest business timestamp", () => {
  const dateOrNull = (value) => value || null;

  assert.equal(financingRadarCandidateUpdatedAt({
    updatedAt: "2026-07-31T08:00:00.000Z",
    workflow: { updatedAt: "2026-08-01T08:00:00.000Z" }
  }, dateOrNull), "2026-08-01T08:00:00.000Z");
});

test("financing radar candidate projection normalizes the lease owner guard", () => {
  assert.deepEqual(financingRadarCandidateWorkGuard({
    workflowWork: { leaseId: " lease_1 ", version: 4 }
  }), { leaseId: "lease_1", version: 4 });
  assert.deepEqual(financingRadarCandidateWorkGuard({}), { leaseId: "", version: -1 });
});
