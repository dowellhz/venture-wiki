"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  hasExplicitTargetRejectionIssue,
  resolveTargetOperatingCompany
} = require("../us-company/target-operating-company-classification.js");

test("legacy non-US result remains a valid overseas operating company with structured evidence", () => {
  const result = resolveTargetOperatingCompany({
    isUsCompany: false,
    confidence: 0.95,
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/company"]
    },
    relevantSourceUrls: ["https://example.com/funding"],
    verificationIssues: ["公司为法国初创企业，非美国公司。"]
  });

  assert.equal(result, true);
});

test("canonical target rejection and explicit entity mismatch remain blocking", () => {
  assert.equal(resolveTargetOperatingCompany({
    isTargetOperatingCompany: false,
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/company"]
    }
  }), false);
  assert.equal(resolveTargetOperatingCompany({
    isUsCompany: false,
    confidence: 0.95,
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/company"]
    },
    verificationIssues: ["公司名不确定，无法确认是否为同一家运营公司。"]
  }), false);
  assert.equal(hasExplicitTargetRejectionIssue("投资机构募基金，不是企业融资"), true);
});
