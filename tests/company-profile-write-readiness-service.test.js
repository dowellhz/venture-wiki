"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  evaluateCompanyProfileWriteReadiness
} = require("../shared-company/company-profile-write-readiness-service.js");

function libraryReport(overrides = {}) {
  return {
    total: 10,
    profileV2Coverage: { count: 10, total: 10, ratio: 1 },
    coreSectionKeyCoverage: { count: 140, total: 140, ratio: 1 },
    coreSectionContentCoverage: { count: 90, total: 140, ratio: 0.6429 },
    fieldEvidenceCoverage: { count: 1, total: 90, ratio: 0.0111 },
    identityDomainCoverage: { count: 4, total: 10, ratio: 0.4 },
    fundingProjectionDriftCount: 0,
    shadowChangedCount: 0,
    unresolvedWarningCount: 25,
    ...overrides
  };
}

test("write readiness allows nonblocking content and evidence observations", () => {
  const readiness = evaluateCompanyProfileWriteReadiness({
    company: libraryReport(),
    overseas: libraryReport()
  }, {
    library: "all",
    limit: 0
  });

  assert.equal(readiness.ready, true);
  assert.equal(readiness.blockingIssueCount, 0);
  assert.ok(readiness.observations.some((item) => (
    item.code === "unresolved_quality_warnings" && item.blocking === false
  )));
  assert.ok(readiness.observations.some((item) => item.code === "field_evidence_incomplete"));
});

test("write readiness blocks partial audits and missing library reports", () => {
  const readiness = evaluateCompanyProfileWriteReadiness({
    company: libraryReport()
  }, {
    library: "company",
    limit: 20
  });

  assert.equal(readiness.ready, false);
  assert.ok(readiness.blockingIssues.some((item) => item.code === "incomplete_audit_scope"));
  assert.ok(readiness.blockingIssues.some((item) => (
    item.code === "missing_library_report" && item.library === "overseas"
  )));
});

test("write readiness blocks incomplete profile state and projection drift", () => {
  const readiness = evaluateCompanyProfileWriteReadiness({
    company: libraryReport({
      profileV2Coverage: { count: 9, total: 10, ratio: 0.9 },
      shadowChangedCount: 1
    }),
    overseas: libraryReport({
      coreSectionKeyCoverage: { count: 139, total: 140, ratio: 0.9929 },
      fundingProjectionDriftCount: 2
    })
  }, {
    library: "all",
    limit: 0
  });

  assert.equal(readiness.ready, false);
  assert.deepEqual(
    readiness.blockingIssues.map((item) => item.code).sort(),
    [
      "core_section_keys_incomplete",
      "funding_projection_drift",
      "profile_v2_coverage_incomplete",
      "shadow_projection_not_converged"
    ]
  );
});

test("write readiness observes isolated high-risk records without blocking eligible records", () => {
  const readiness = evaluateCompanyProfileWriteReadiness({
    company: libraryReport({
      coreSectionKeyCoverage: { count: 139, total: 140, ratio: 0.9929 },
      shadowChangedCount: 1,
      isolatedRecordCount: 1,
      writeEligibility: {
        total: 9,
        profileV2Coverage: { count: 9, total: 9, ratio: 1 },
        coreSectionKeyCoverage: { count: 126, total: 126, ratio: 1 },
        shadowChangedCount: 0,
        fundingProjectionDriftCount: 0
      }
    }),
    overseas: libraryReport()
  }, {
    library: "all",
    limit: 0
  });

  assert.equal(readiness.ready, true);
  assert.ok(readiness.observations.some((item) => (
    item.code === "isolated_high_risk_records"
    && item.library === "company"
    && item.count === 1
  )));
});
