"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCompanyAuditInput,
  createQualityDecision,
  qualityContentRevision,
  verifyQualityDecisionRevision
} = require("../quality/public.js");

test("quality decisions bind to content revision and reject stale content", () => {
  const subject = company({ summary: "原始摘要" });
  const decision = createQualityDecision({ subject, policyVersion: "company-policy-v1", outcome: "allowed" });
  assert.equal(verifyQualityDecisionRevision(decision, structuredClone(subject)).ok, true);
  const stale = verifyQualityDecisionRevision(decision, company({ summary: "内容已变化" }));
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "quality_revision_conflict");
});

test("medium and low findings remain observable warnings without becoming blockers", () => {
  const decision = createQualityDecision({
    subject: company(),
    outcome: "allowed",
    findings: [
      { category: "thin_optional_section", severity: "medium", message: "栏目较薄" },
      { category: "style_hint", severity: "low", message: "可改善文风" }
    ]
  });
  assert.equal(decision.blockingFindings.length, 0);
  assert.deepEqual(decision.warnings.map((finding) => finding.code), ["thin_optional_section", "style_hint"]);
});

test("company audit input has stable source ordering and detects content changes", () => {
  const first = createCompanyAuditInput({
    entry: company(),
    sources: [{ id: "b" }, { id: "a" }],
    profile: "financing_radar",
    policyVersion: "company-policy-v1"
  });
  const repeated = createCompanyAuditInput({
    entry: company(),
    sources: [{ id: "a" }, { id: "b" }],
    profile: "financing_radar",
    policyVersion: "company-policy-v1"
  });
  assert.equal(first.subjectRevision, repeated.subjectRevision);
  assert.deepEqual(first.sources, repeated.sources);
  assert.notEqual(first.subjectRevision, qualityContentRevision(company({ summary: "变化" })));
});

function company(overrides = {}) {
  return {
    id: "company_1",
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业软件公司。",
    companyIntro: "测试公司提供企业软件。",
    sections: {},
    sourceIds: ["source_2", "source_1"],
    ...overrides
  };
}
