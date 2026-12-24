"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { inspectRemediationFinding, projectRemediationRecheck } = require("../quality/wiki-lint-remediation-recheck.js");
const now = () => "2026-09-29T00:00:00.000Z";
const entry = { id: "e", type: "公司", summary: "公司介绍".repeat(30), companyIntro: "介绍".repeat(100), sourceIds: ["s"] };
const finding = { id: "f", targetType: "entry", targetId: "e", category: "thin_company_intro", status: "open" };
const sources = [{ id: "s", parsedText: "原文证据" }];
function projected(category = finding.category) {
  return { entry: structuredClone(entry), finding: { ...finding, category, detail: { remediationApplied: { executionId: "x", requiresReaudit: true } } },
    execution: { id: "x", stage: "applied", status: "succeeded" }, outcome: { ok: true, applied: true, requiresReaudit: true } };
}
test("recheck uses the complete original rule scope, not whether one patch applied", () => {
  const complete = projectRemediationRecheck(projected(), sources, { now });
  assert.equal(complete.finding.status, "resolved");
  assert.equal(complete.outcome.findingResolved, true);
  assert.equal(complete.finding.resolvedAt, now());
  const incomplete = projected(); incomplete.entry.companyIntro = "short";
  const result = projectRemediationRecheck(incomplete, sources, { now });
  assert.equal(result.finding.status, "open");
  assert.equal(result.outcome.recheckStatus, "remaining");
  const gaps = projected("company_field_gap");
  gaps.entry.sections = { 官网: "https://example.com" };
  projectRemediationRecheck(gaps, sources, { now });
  assert.equal(gaps.finding.status, "open");
  assert.ok(gaps.finding.detail.remediationRecheck.remaining.some(item => item.field === "成立时间"));
});
test("factual, temporal and unsupported findings stay pending without another model call", () => {
  for (const category of ["cross_page_contradiction", "stale_claim", "thin_ceo_profile", "unknown"]) {
    const input = projected(category); input.entry.updatedAt = now();
    const result = projectRemediationRecheck(input, sources, { now });
    assert.equal(result.outcome.requiresReaudit, true);
    assert.equal(result.finding.status, "open");
    assert.equal(result.entry.companyIntro, entry.companyIntro);
  }
  const audit = projected(); audit.finding.detail.auditProjection = { reviewVersion: 1 };
  assert.equal(projectRemediationRecheck(audit, sources, { now }).outcome.requiresReaudit, true);
});
test("citation scope requires verifier and full evidence, and missing citations cannot masquerade as resolved verification", () => {
  const f = { ...finding, category: "citation_unverified" };
  assert.equal(inspectRemediationFinding({ entry, finding: f, sources }, { now }).status, "pending");
  const options = { now, citationEvidenceService: { verifyEntryCitations: () => [] } };
  assert.equal(inspectRemediationFinding({ entry, finding: f, sources: [] }, options).ok, false);
  assert.equal(inspectRemediationFinding({ entry, finding: f, sources }, options).status, "remaining");
  const cited = { ...entry, citations: { one: { quote: "原文证据", sourceId: "s" } } };
  assert.equal(inspectRemediationFinding({ entry: cited, finding: f, sources }, options).status, "resolved");
  options.citationEvidenceService.verifyEntryCitations = () => [{ id: "one", ok: false }];
  assert.equal(inspectRemediationFinding({ entry: cited, finding: f, sources }, options).status, "remaining");
});
test("failed or unconfirmed rechecks preserve generated content and remain visible for retry", () => {
  for (const inspectFinding of [() => { throw new Error("checker down"); }, () => undefined,
    () => ({ ok: true, category: finding.category, status: "resolved", remaining: [{}] }),
    input => { input.entry.companyIntro = "corrupted"; return { ok: false, error: "invalid" }; }]) {
    const result = projectRemediationRecheck(projected(), sources, { inspectFinding, now });
    assert.equal(result.entry.companyIntro, entry.companyIntro);
    assert.equal(result.finding.status, "open");
    assert.equal(result.outcome.applied, true);
    assert.equal(result.outcome.requiresReaudit, true);
  }
  const review = projected(); review.execution.stage = "queued";
  assert.equal(projectRemediationRecheck(review, sources, { inspectFinding: () => assert.fail(), now }), review);
});
