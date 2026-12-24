"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  resetStuckFinancingCandidate
} = require("../radar-company/financing-candidate-reset-service.js");

test("stuck financing candidate reset returns the candidate to a visible active workflow", () => {
  const result = resetStuckFinancingCandidate({
    id: "candidate_1",
    companyName: "测试公司",
    autoIngestStatus: "running",
    autoIngestDisposition: "retryable",
    autoIngestFailureCategory: "transient",
    autoIngestJobId: "job_1",
    autoIngestNextRetryAt: "2026-08-09T12:00:00.000Z",
    workflow: {
      version: 1,
      stage: "generating",
      outcome: "pending",
      blockingCode: "",
      nextAction: "continue_generation",
      nextActionAt: "",
      lastEvent: "ingest_started"
    }
  }, { updatedAt: "2026-08-09T12:30:00.000Z" });

  assert.equal(result.autoIngestStatus, "");
  assert.equal(result.autoIngestDisposition, "");
  assert.equal(result.autoIngestJobId, "");
  assert.equal(result.workflow.stage, "discovered");
  assert.equal(result.workflow.lastEvent, "reopen");
  assert.equal(result.workflow.updatedAt, "2026-08-09T12:30:00.000Z");
});
