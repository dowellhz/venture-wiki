"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assessExternalInsightEvidence,
  normalizeProspectusExternalInsights
} = require("../industry-prospectus/prospectus-external-evidence-policy-service.js");
const {
  assessProspectusFindingActionability
} = require("../industry-prospectus/prospectus-finding-actionability-service.js");

test("a single traceable media source can enrich ordinary prospectus content with attribution", () => {
  const assessment = assessExternalInsightEvidence({
    riskLevel: "low",
    evidence: [{
      id: "e_media",
      title: "公司商业化进展",
      url: "https://example.com/news",
      finding: "公司完成新产品交付",
      sourceTier: "D",
      independence: "unknown"
    }]
  });

  assert.equal(assessment.accepted, true);
  assert.equal(assessment.canSupportConclusion, true);
  assert.equal(assessment.disclosureMode, "attributed");
  assert.equal(assessment.sourceCount, 1);
});

test("a single weak source for a high-risk fact is retained as a lead but cannot support the conclusion", () => {
  const insights = normalizeProspectusExternalInsights([{
    id: "insight_market_share",
    category: "market_share",
    statement: "媒体称公司市场份额达到20%",
    evidenceIds: ["e_media"]
  }], [{
    id: "e_media",
    title: "市场份额报道",
    url: "https://example.com/market",
    finding: "报道称市场份额达到20%",
    sourceTier: "D",
    independence: "unknown"
  }]);

  assert.equal(insights.length, 1);
  assert.equal(insights[0].riskLevel, "high");
  assert.equal(insights[0].accepted, true);
  assert.equal(insights[0].canUseInBody, true);
  assert.equal(insights[0].canSupportConclusion, false);
  assert.equal(insights[0].disclosureMode, "attributed");
});

test("one primary source is sufficient for a high-risk external update", () => {
  const assessment = assessExternalInsightEvidence({
    riskLevel: "high",
    evidence: [{
      id: "e_filing",
      title: "交易所配发结果",
      url: "https://hkexnews.hk/example.pdf",
      finding: "最终发售价为85.50港元",
      evidenceType: "filing",
      sourceTier: "A",
      independence: "independent"
    }]
  });

  assert.equal(assessment.accepted, true);
  assert.equal(assessment.canSupportConclusion, true);
  assert.equal(assessment.disclosureMode, "fact");
  assert.equal(assessment.sourceCount, 1);
});

test("quality actionability downgrades ordinary single-source provenance findings", () => {
  const result = assessProspectusFindingActionability({
    severity: "high",
    category: "external_provenance",
    claimRisk: "medium",
    problem: "该团队履历只有一个媒体来源"
  });

  assert.equal(result.finding.severity, "medium");
  assert.match(result.limitation, /不构成.*发布阻断/u);
});

test("high-risk external provenance conflicts remain blocking candidates", () => {
  const result = assessProspectusFindingActionability({
    severity: "high",
    category: "external_provenance",
    claimRisk: "high",
    problem: "弱来源市场份额被写成无归因确定事实"
  });

  assert.equal(result.finding.severity, "high");
  assert.equal(result.limitation, "");
});
