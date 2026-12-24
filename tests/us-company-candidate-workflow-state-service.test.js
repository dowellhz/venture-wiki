"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  linkCandidateToExistingCompany,
  normalizeCandidateDecisionState,
  reconcileCandidateWorkflowState,
  resolveCandidateDecision
} = require("../us-company/candidate-workflow-state-service.js");

test("candidate workflow explicitly transitions an exact-source match to terminal linked state", () => {
  const linked = linkCandidateToExistingCompany({
    id: "candidate",
    status: "evidence_pending",
    enrichmentStatus: "pending"
  }, {
    entryId: "company",
    entryTitle: "Company",
    score: 0.99,
    matchedSourceUrls: ["https://news.example/company"]
  }, {
    now: "2026-08-07T00:00:00.000Z",
    skipEnrichment: true
  });
  assert.equal(linked.status, "linked_existing");
  assert.equal(linked.linkedAt, "2026-08-07T00:00:00.000Z");
  assert.equal(linked.enrichmentStatus, "skipped_existing_source");
});

test("candidate decision resolver restores the newest valid historical decision", () => {
  const older = { action: "hold", missing: ["至少 2 个独立来源"], evaluatedAt: "2026-07-13T00:00:00.000Z" };
  const newer = { action: "hold", missing: ["至少 2 个融资字段"], evaluatedAt: "2026-07-14T00:00:00.000Z" };
  const candidate = { automationDecision: null, decision: null, decisions: [older, null, newer] };

  assert.equal(resolveCandidateDecision(candidate), newer);
  const normalized = normalizeCandidateDecisionState(candidate);
  assert.equal(normalized.automationDecision, newer);
  assert.deepEqual(normalized.decisions, [newer, older]);
});

test("candidate workflow reconciliation normalizes linked and ready states", () => {
  const linked = reconcileCandidateWorkflowState({
    id: "linked",
    status: "enriched",
    linkedEntryId: "us-1",
    matchStatus: "linked_existing"
  });
  assert.equal(linked.status, "linked_existing");
  assert.equal(linked.matchStatus, "linked_existing");

  const ready = reconcileCandidateWorkflowState({
    id: "ready",
    status: "enriched",
    confidence: 0.7,
    decisions: [{ action: "auto_publish_ready", passed: true, confidence: 0.92, evaluatedAt: "2026-07-14T00:00:00.000Z" }]
  });
  assert.equal(ready.status, "auto_publish_ready");
  assert.equal(ready.confidence, 0.92);
});

test("candidate workflow reconciliation does not confirm an unapproved match candidate", () => {
  const candidate = reconcileCandidateWorkflowState({
    id: "match",
    status: "enriched",
    linkedEntryId: "us-1",
    matchStatus: "linked_existing_candidate"
  });
  assert.equal(candidate.status, "enriched");
  assert.equal(candidate.matchStatus, "linked_existing_candidate");
});

test("candidate workflow reconciliation preserves archived terminal states", () => {
  const archived = reconcileCandidateWorkflowState({
    status: "archived_low_confidence",
    linkedEntryId: "us-1",
    decisions: [null]
  });
  assert.equal(archived.status, "archived_low_confidence");
  assert.deepEqual(archived.decisions, []);
});
