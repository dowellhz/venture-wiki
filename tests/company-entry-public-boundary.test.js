"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const companyEntryIntegration = require("../company/entry-integration-public.js");

test("company exposes the entry integration policies through one stable public boundary", () => {
  const requiredCapabilities = [
    "applyCompanyProfileProjection",
    "buildCanonicalCompanyIntro",
    "buildCompanyProfileRemediationPlan",
    "buildCompanyQualityGateAudit",
    "canonicalizeCompanyEntry",
    "createCompanyDraftQualityPolicy",
    "createCompanyEvidenceService",
    "evaluateCompanyPublishGate",
    "inspectCompanyQuality",
    "reviewCompanyFundingBeforePublication"
  ];

  for (const capability of requiredCapabilities) {
    assert.equal(typeof companyEntryIntegration[capability], "function", `${capability} must remain callable`);
  }
  assert.ok(Object.isFrozen(companyEntryIntegration));
});
