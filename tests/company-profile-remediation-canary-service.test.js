"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildCompanyProfileRemediationCanaryPreview
} = require("../company/company-profile-remediation-canary-service.js");

function entry(overrides = {}) {
  return {
    id: "entry_canary",
    type: "公司",
    title: "Canary 公司",
    sections: {
      公司简介: "提供企业服务。",
      产品与服务: ""
    },
    companyProfile: { schemaVersion: 2 },
    companyProfileQuality: {
      blocking: false,
      warnings: [{
        code: "missing_core_sections",
        severity: "warning",
        message: "产品与服务待补"
      }],
      remediationIntents: [{
        code: "supplement_core_sections",
        targetFields: ["sections.产品与服务"],
        sourceStrategy: "field_targeted_sources"
      }]
    },
    ...overrides
  };
}

test("remediation canary previews one explicit missing section", () => {
  const preview = buildCompanyProfileRemediationCanaryPreview(entry(), {
    targetSections: ["产品与服务"]
  });

  assert.equal(preview.eligible, true);
  assert.deepEqual(preview.missingTargetSections, ["产品与服务"]);
  assert.deepEqual(preview.remediationPlan.targetSections, ["产品与服务"]);
  assert.equal(preview.remediationPlan.preservationPolicy.archiveEntry, false);
});

test("remediation canary requires an explicit target before execute", () => {
  const preview = buildCompanyProfileRemediationCanaryPreview(entry());

  assert.equal(preview.eligible, false);
  assert.ok(preview.issues.includes("target_section_required_for_execute"));
  assert.deepEqual(preview.missingTargetSections, ["产品与服务"]);
  assert.equal(preview.remediationPlan, null);
});

test("remediation canary rejects existing sections and high-risk warnings", () => {
  const existing = buildCompanyProfileRemediationCanaryPreview(entry({
    sections: { 产品与服务: "现有产品内容。" }
  }), {
    targetSections: ["产品与服务"]
  });
  const highRisk = buildCompanyProfileRemediationCanaryPreview(entry({
    companyProfileQuality: {
      blocking: false,
      warnings: [{ code: "fact_conflict", severity: "high" }],
      remediationIntents: [{
        code: "supplement_core_sections",
        targetFields: ["sections.产品与服务"]
      }]
    }
  }), {
    targetSections: ["产品与服务"]
  });

  assert.equal(existing.eligible, false);
  assert.ok(existing.issues.includes("section_not_missing:产品与服务"));
  assert.equal(highRisk.eligible, false);
  assert.ok(highRisk.issues.includes("blocking_or_high_risk_quality_issue"));
});
