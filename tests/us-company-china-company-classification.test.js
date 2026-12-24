"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MIN_CHINA_COMPANY_CONFIDENCE,
  buildChinaCompanyClassification,
  buildChinaCompanyClassificationMetrics,
  isHighConfidenceChinaCompany
} = require("../us-company/china-company-classification.js");

test("China company classification requires confidence and corroborated evidence", () => {
  const strong = "https://company.example.cn/about";
  assert.equal(MIN_CHINA_COMPANY_CONFIDENCE, 0.9);
  assert.equal(isHighConfidenceChinaCompany({
    aiNormalization: {
      isChineseCompany: true,
      chinaCompanyConfidence: 0.9,
      chinaCompanyEvidenceUrls: [strong],
      strongSourceUrls: [strong]
    }
  }), true);
  assert.equal(isHighConfidenceChinaCompany({
    chinaCompanyClassification: {
      isChineseCompany: true,
      chinaCompanyConfidence: 1,
      chinaCompanyEvidenceUrls: ["https://a.example/x", "https://b.example/y"]
    }
  }), true);
  assert.equal(isHighConfidenceChinaCompany({
    isChineseCompany: true,
    chinaCompanyConfidence: 0.89,
    chinaCompanyEvidenceUrls: ["https://a.example", "https://b.example"]
  }), false);
});

test("manual false-positive review always prevents China-company blocking", () => {
  assert.equal(isHighConfidenceChinaCompany({
    chinaCompanyReviewStatus: "false_positive",
    isChineseCompany: true,
    chinaCompanyConfidence: 1,
    chinaCompanyEvidenceUrls: ["https://a.example", "https://b.example"]
  }), false);
  assert.equal(isHighConfidenceChinaCompany({ isChineseCompany: false, chinaCompanyConfidence: 1 }), false);
  assert.equal(isHighConfidenceChinaCompany({ isChineseCompany: true, chinaCompanyConfidence: 1, chinaCompanyEvidenceUrls: ["invalid"] }), false);
});

test("China company classification cleans URLs confidence and reason", () => {
  const classification = buildChinaCompanyClassification({
    isChineseCompany: true,
    chinaCompanyConfidence: 1.234,
    chinaCompanyEvidenceUrls: [
      "https://example.com/",
      "https://example.com",
      "ftp://example.com/file",
      "not-url"
    ],
    chinaCompanyReason: `  中国主体   ${"证据".repeat(200)} `
  });
  assert.equal(classification.isChineseCompany, true);
  assert.equal(classification.chinaCompanyConfidence, 1);
  assert.deepEqual(classification.chinaCompanyEvidenceUrls, ["https://example.com"]);
  assert.equal(classification.chinaCompanyReason.length, 240);

  assert.equal(buildChinaCompanyClassification({ chinaCompanyConfidence: -1 }).chinaCompanyConfidence, 0);
  assert.equal(buildChinaCompanyClassification({ chinaCompanyConfidence: "bad" }).chinaCompanyConfidence, 0);
});

test("China company metrics accept AI classifications and non-array input", () => {
  assert.deepEqual(buildChinaCompanyClassificationMetrics(null), {
    classified: 0,
    archived: 0,
    reviewed: 0,
    confirmed: 0,
    falsePositive: 0,
    accuracy: null,
    falsePositiveRate: null,
    hasReviewedSamples: false
  });
  const metrics = buildChinaCompanyClassificationMetrics([
    { aiNormalization: { isChineseCompany: true }, chinaCompanyReviewStatus: "confirmed" },
    { isChineseCompany: false, status: "archived_china_company" },
    { isChineseCompany: true, chinaCompanyReviewStatus: "pending" }
  ]);
  assert.equal(metrics.classified, 2);
  assert.equal(metrics.archived, 1);
  assert.equal(metrics.reviewed, 1);
  assert.equal(metrics.accuracy, 1);
  assert.equal(metrics.falsePositiveRate, 0);
});
