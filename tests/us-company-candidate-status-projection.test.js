"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { projectCandidateStatus, countCandidateMainStates } = require("../us-company/candidate-status-projection.js");
const { buildRadarCandidateMetrics, filterRadarCandidates } = require("../frontend/us-company/view-radar-candidate-model.js");

test("candidate state projection counts each candidate once and separates prechecks from executable readiness", () => {
  const candidates = [
    { status: "auto_publish_ready" },
    { status: "auto_publish_ready", ingestStatus: "failed", ingestAttempts: 1 },
    { status: "auto_publish_ready", ingestStatus: "failed", ingestAttempts: 2 },
    { status: "auto_publish_ready", ingestStatus: "running" },
    { status: "published_new", ingestStatus: "failed" },
    { status: "archived_china_company", ingestStatus: "failed" },
    { status: "entity_review_required", publishedUsCompanyId: "conflicted" }
  ].map((candidate) => ({ ...candidate, workflowProjection: projectCandidateStatus(candidate) }));
  const counts = countCandidateMainStates(candidates);
  assert.equal(Object.values(counts).reduce((sum, count) => sum + count, 0), candidates.length);
  assert.deepEqual(candidates.map((item) => item.workflowProjection.mainState),
    ["ready", "retry_wait", "budget_exhausted", "running", "published", "archived", "entity_review"]);
  assert.equal(candidates[2].workflowProjection.prechecksPassed, true);
  assert.equal(candidates[2].workflowProjection.autoExecutable, false);
  assert.equal(buildRadarCandidateMetrics(candidates).ready, 1);
  assert.equal(buildRadarCandidateMetrics(candidates).failed, 2);
  assert.equal(filterRadarCandidates(candidates, "ready").length, 1);
});
