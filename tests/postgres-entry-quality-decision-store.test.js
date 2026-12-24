"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  PostgresEntryQualityDecisionStore
} = require("../storage/postgres/quality/postgres-entry-quality-decision-store.js");

test("quality decision store appends idempotently through the caller transaction", async () => {
  const calls = [];
  const rootQuery = async () => { throw new Error("root query should not be used"); };
  const store = new PostgresEntryQualityDecisionStore({ query: rootQuery });
  const result = await store.appendDecisionWithClient({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ decision_id: "quality-decision-1" }] };
    }
  }, fixture());

  assert.deepEqual(result, { appended: true, decisionId: "quality-decision-1" });
  assert.match(calls[0].sql, /ON CONFLICT \(subject_type, subject_id, content_revision, policy_version, decision_fingerprint\) DO NOTHING/);
  assert.equal(calls[0].params[9], "allowed");
});

test("quality decision store reads the latest revision-bound result", async () => {
  const store = new PostgresEntryQualityDecisionStore({
    query: async () => ({ rows: [{
      decision_id: "quality-decision-1",
      subject_type: "entry",
      subject_id: "entry_1",
      content_revision: "sha256:abc",
      entry_revision: 4,
      draft_id: "draft_1",
      policy_profile: "default",
      policy_version: "entry-quality-policy-v1",
      decision_fingerprint: "decision-fingerprint-1",
      outcome: "allowed",
      gate_decision: "ready",
      quality_status: "ready",
      quality_score: "92",
      findings: [],
      details: {},
      decided_by: "审核人",
      decided_at: new Date("2026-10-05T00:00:00Z")
    }] })
  });

  const result = await store.readLatestDecision({ subjectType: "entry", subjectId: "entry_1" });
  assert.equal(result.entryRevision, 4);
  assert.equal(result.qualityScore, 92);
});

function fixture() {
  return {
    decisionId: "quality-decision-1",
    subjectType: "entry",
    subjectId: "entry_1",
    contentRevision: "sha256:abc",
    entryRevision: 4,
    draftId: "draft_1",
    policyProfile: "default",
    policyVersion: "entry-quality-policy-v1",
    decisionFingerprint: "decision-fingerprint-1",
    outcome: "allowed",
    gateDecision: "ready",
    qualityStatus: "ready",
    qualityScore: 92,
    findings: [],
    details: {},
    decidedBy: "审核人",
    decidedAt: "2026-10-05T00:00:00.000Z"
  };
}
