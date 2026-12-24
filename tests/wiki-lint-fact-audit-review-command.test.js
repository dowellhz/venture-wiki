"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { reviewFactAuditFinding } = require("../quality/wiki-lint-fact-audit-review-command.js");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");
const expected = { jobId: "j", inputRevision: "input", reviewVersion: 0 };
const finding = () => ({ id: "lint_fact_audit_e", category: "cross_page_contradiction", targetType: "entry", status: "open",
  detail: { auditProjection: { ...expected, version: 1 }, contradictions: [{ field: "CEO" }] } });
test("fact audit review records a reason and actor without resolving factual conflicts or rewriting evidence", async () => {
  for (const [action, status] of [["acknowledge", "wontfix"], ["require_review", "awaiting_review"], ["reopen", "open"]]) {
    const current = finding();
    const result = await reviewFactAuditFinding({ findingId: current.id, expected, action, reason: "核对来源后的判断" }, {
      actor: "reviewer", now: () => "2026-09-29T00:00:00Z", commit: async command => command.transition(current)
    });
    assert.equal(result.finding.status, status);
    assert.equal(result.finding.detail.auditProjection.reviewVersion, 1);
    assert.deepEqual(result.finding.detail.contradictions, current.detail.contradictions);
    assert.equal(result.finding.detail.auditReview.actor, "reviewer");
    assert.equal(current.status, "open");
  }
});
test("invalid or stale audit review cannot claim success or use a client supplied actor", async () => {
  let calls = 0;
  const commit = async () => { calls++; return { ok: false, code: "FACT_AUDIT_REVIEW_CONFLICT" }; };
  const payload = { findingId: "lint_fact_audit_e", expected, action: "acknowledge", reason: "checked", actor: "forged" };
  assert.equal((await reviewFactAuditFinding(payload, { commit })).code, "FACT_AUDIT_REVIEW_INVALID");
  for (const change of [{ reason: "" }, { action: "resolve" }, { expected: {} }, { findingId: "ordinary" }]) {
    assert.equal((await reviewFactAuditFinding({ ...payload, ...change }, { commit, actor: "server" })).ok, false);
  }
  assert.equal(calls, 0);
  const service = createWikiLintService({ readState: async () => ({}), writeState: async () => {}, commitFactAuditFindingReview: commit });
  assert.equal((await service.reviewFactAuditFinding(payload, { actor: "server" })).code, "FACT_AUDIT_REVIEW_CONFLICT");
  assert.equal(calls, 1);
  const current = { ...finding(), status: "resolved" };
  assert.equal((await reviewFactAuditFinding(payload, { actor: "server", commit: async command => command.transition(current) })).ok, false);
});
