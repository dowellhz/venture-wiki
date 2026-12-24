"use strict";

const {
  COMPANY_PROFILE_CORE_SECTION_SET
} = require("../shared-company/company-profile-section-contract.js");
const {
  hasSubstantiveSectionValue
} = require("../shared-company/company-profile-projection-service.js");
const {
  buildCompanyProfileRemediationPlan
} = require("./company-profile-remediation-planner.js");

function buildCompanyProfileRemediationCanaryPreview(entry = {}, {
  targetSections = []
} = {}) {
  const requestedSections = uniqueStrings(targetSections);
  const quality = entry.companyProfileQuality || {};
  const warnings = Array.isArray(quality.warnings) ? quality.warnings : [];
  const fullPlan = buildCompanyProfileRemediationPlan({
    entry,
    qualityProfile: "company_profile_v2"
  });
  const availableTargetSections = fullPlan.targetSections.filter((section) => (
    COMPANY_PROFILE_CORE_SECTION_SET.has(section)
  ));
  const missingTargetSections = availableTargetSections.filter((section) => (
    !hasSubstantiveSectionValue(entry.sections?.[section])
  ));
  const issues = [];

  if (!entry.id) issues.push("entry_id_missing");
  if (entry.type !== "公司") issues.push("unsupported_entry_type");
  if (Number(entry.companyProfile?.schemaVersion || 0) !== 2) {
    issues.push("profile_v2_missing");
  }
  if (quality.blocking === true || hasHighRiskWarning(warnings)) {
    issues.push("blocking_or_high_risk_quality_issue");
  }
  if (!warnings.length && !fullPlan.targetFields.length) {
    issues.push("no_actionable_quality_issue");
  }
  if (!requestedSections.length) issues.push("target_section_required_for_execute");
  for (const section of requestedSections) {
    if (!COMPANY_PROFILE_CORE_SECTION_SET.has(section)) {
      issues.push(`unsupported_target_section:${section}`);
    } else if (!availableTargetSections.includes(section)) {
      issues.push(`section_not_in_remediation_plan:${section}`);
    } else if (!missingTargetSections.includes(section)) {
      issues.push(`section_not_missing:${section}`);
    }
  }

  const plan = requestedSections.length
    ? buildCompanyProfileRemediationPlan({
      entry,
      qualityProfile: "company_profile_v2",
      context: {
        targetFields: requestedSections.map((section) => `sections.${section}`),
        restrictToTargetFields: true,
        reasonCodes: ["profile_v2_remediation_canary"]
      }
    })
    : null;

  return {
    entryId: String(entry.id || "").trim(),
    title: String(entry.title || "").trim(),
    eligible: issues.length === 0,
    issues,
    warningCodes: uniqueStrings(warnings.map((warning) => warning?.code)),
    availableTargetSections,
    missingTargetSections,
    requestedTargetSections: requestedSections,
    remediationPlan: plan
  };
}

function hasHighRiskWarning(warnings = []) {
  return warnings.some((warning) => (
    warning?.blocking === true
    || ["critical", "high"].includes(String(warning?.severity || "").toLowerCase())
  ));
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

module.exports = {
  buildCompanyProfileRemediationCanaryPreview,
  hasHighRiskWarning
};
