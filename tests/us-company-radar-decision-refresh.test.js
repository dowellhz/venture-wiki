"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateUsCompanyCandidate, refreshUsCompanyCandidateDecision } = require("../us-company/decision-service.js");
const { canAutoPublishCandidate } = require("../us-company/candidate-workflow-service.js");
const { projectCandidateStatus } = require("../us-company/candidate-status-projection.js");

function readyCandidate() {
  const candidate = { nameEn: "Example", confidence: 0.9, fundingAmount: "$12M", fundingRound: "seed",
    oneLinerEn: "Example is an AI software platform.", sourceUrls: ["https://example.com", "https://news.example.com"],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 } };
  const evaluated = evaluateUsCompanyCandidate(candidate);
  return { ...candidate, status: evaluated.status, automationDecision: evaluated.decision };
}

test("legacy ready decision is refreshed when the current source correction blocks execution", () => {
  const candidate = { ...readyCandidate(), sourceCorrection: { diagnosis: "historical_event",
    terminalAction: "historical_verified", confidence: 0.95 } };
  assert.equal(canAutoPublishCandidate(candidate), false);
  const refreshed = refreshUsCompanyCandidateDecision(candidate);
  assert.notEqual(refreshed.status, "auto_publish_ready");
  assert.equal(refreshed.automationDecision.passed, false);
  assert.equal(refreshed.automationDecision.sourceCorrectionGate.blocking, true);
  assert.equal(projectCandidateStatus(refreshed).mainState, "evidence_pending");
});

test("a matching decision revision still repairs a stale ready status", () => {
  const candidate = { ...readyCandidate(), sourceCorrection: { diagnosis: "historical_event",
    terminalAction: "historical_verified", confidence: 0.95 } };
  candidate.automationDecision = evaluateUsCompanyCandidate(candidate).decision;
  const refreshed = refreshUsCompanyCandidateDecision(candidate);
  assert.notEqual(refreshed.status, "auto_publish_ready");
});

test("nonblocking acquisition warnings preserve automatic publication readiness", () => {
  const candidate = { ...readyCandidate(), sourceCorrection: { diagnosis: "fetch_blocked", terminalAction: "wait_fetch" } };
  assert.equal(refreshUsCompanyCandidateDecision(candidate).status, "auto_publish_ready");
  assert.equal(canAutoPublishCandidate(candidate), true);
});
