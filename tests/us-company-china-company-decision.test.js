"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateUsCompanyCandidate } = require("../us-company/decision-service.js");
const { normalizeUsCompanyRadarCandidateResult } = require("../us-company/ai/radar-normalizer.js");
const { buildChinaCompanyClassificationMetrics } = require("../us-company/china-company-classification.js");

test("US candidate decision archives a high-confidence Chinese company classification", () => {
  const sourceA = "https://company.example.cn/about";
  const sourceB = "https://news.example.com/china-company";
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Example Robotics",
    isChineseCompany: true,
    chinaCompanyConfidence: 0.96,
    chinaCompanyEvidenceUrls: [sourceA, sourceB],
    chinaCompanyReason: "官网与融资报道均确认该主体是中国公司。",
    relevantSourceUrls: [sourceA, sourceB],
    strongSourceUrls: [sourceA],
    confidence: 0.94
  });
  const decision = evaluateUsCompanyCandidate({ ...normalized, aiNormalization: normalized });

  assert.equal(normalized.isChineseCompany, true);
  assert.equal(decision.status, "enriched");
  assert.equal(decision.decision.action, "auto_archive_china_company");
});

test("US candidate decision does not classify weak China location signals as a Chinese company", () => {
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Global AI",
    isChineseCompany: true,
    chinaCompanyConfidence: 0.72,
    chinaCompanyEvidenceUrls: ["https://example.com/single-weak-source"],
    headquartersText: "The article mentions a Beijing office.",
    confidence: 0.9,
    fundingAmount: "$12M",
    fundingRound: "Seed",
    oneLinerEn: "Global AI builds an enterprise AI software platform.",
    sourceUrls: ["https://example.com/a", "https://example.com/b"],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });

  assert.notEqual(decision.decision.action, "auto_archive_china_company");
});

test("US candidate decision does not archive a high-confidence China label without source-backed classification", () => {
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Global AI",
    isChineseCompany: true,
    chinaCompanyConfidence: 0.96,
    chinaCompanyEvidenceUrls: ["https://example.com/weak-location-mention"],
    confidence: 0.9,
    fundingAmount: "$12M",
    oneLinerEn: "Global AI builds an enterprise AI software platform.",
    sourceUrls: ["https://example.com/funding"],
    sourceEvidence: [{
      field: "fundingAmount",
      value: "$12M",
      sourceUrl: "https://example.com/funding",
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 }
  });

  assert.notEqual(decision.decision.action, "auto_archive_china_company");
});

test("China-company metrics calculate accuracy only from manually reviewed candidates", () => {
  const metrics = buildChinaCompanyClassificationMetrics([
    { status: "archived_china_company", isChineseCompany: true, chinaCompanyReviewStatus: "confirmed" },
    { status: "enriched", isChineseCompany: true, chinaCompanyReviewStatus: "false_positive" },
    { status: "archived_china_company", isChineseCompany: true }
  ]);

  assert.deepEqual(metrics, {
    classified: 3,
    archived: 2,
    reviewed: 2,
    confirmed: 1,
    falsePositive: 1,
    accuracy: 0.5,
    falsePositiveRate: 0.5,
    hasReviewedSamples: true
  });
});

test("China company classification metrics expose pending review state", () => {
  assert.deepEqual(buildChinaCompanyClassificationMetrics([
    { isChineseCompany: true, status: "archived_china_company" }
  ]), {
    classified: 1,
    archived: 1,
    reviewed: 0,
    confirmed: 0,
    falsePositive: 0,
    accuracy: null,
    falsePositiveRate: null,
    hasReviewedSamples: false
  });
});
