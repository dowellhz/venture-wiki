"use strict";

const { createHash } = require("node:crypto");

const PROFILE_TO_SECTION = {
  "leadership.ceo": "CEO",
  "leadership.founders": "创始团队",
  "business.introduction": "公司简介",
  "business.positioning": "公司定位",
  "business.coreBusiness": "核心业务",
  "business.products": "产品与服务",
  "business.businessModel": "商业模式",
  "business.progress": "经营进展",
  "financials.narrative": "财务与经营数据",
  "assessment.risks": "风险与问题",
  "assessment.opinion": "观点"
};

function buildCompanyProfileRemediationPlan({
  entry = {},
  qualityProfile = "company_profile_v2",
  context = {}
} = {}) {
  const quality = entry.companyProfileQuality || {};
  const intents = normalizeIntents(context.remediationIntents || quality.remediationIntents);
  const warnings = normalizeWarnings(context.qualityWarnings || quality.warnings);
  const requestedTargets = uniqueStrings(context.targetFields);
  const intentTargets = intents.flatMap((intent) => intent.targetFields);
  const targetFields = context.restrictToTargetFields === true && requestedTargets.length
    ? requestedTargets
    : uniqueStrings([...requestedTargets, ...intentTargets]);
  const targetSections = uniqueStrings(targetFields.map(toSectionField).filter(Boolean));
  const reasonCodes = uniqueStrings([
    ...warnings.map((warning) => warning.code),
    ...intents.map((intent) => intent.code),
    ...(context.reasonCodes || [])
  ]);
  const sourceStrategies = uniqueStrings(intents.map((intent) => intent.sourceStrategy));
  const intent = resolveRemediationIntent(intents);
  const stablePlan = {
    schemaVersion: 1,
    entryId: cleanText(entry.id || context.entryId),
    qualityProfile: cleanText(qualityProfile) || "company_profile_v2",
    status: "planned",
    intent,
    blocking: false,
    reasonCodes: reasonCodes.length ? reasonCodes : ["legacy_quality_remediation"],
    targetFields,
    targetSections,
    sourceStrategies: sourceStrategies.length
      ? sourceStrategies
      : ["existing_sources", "field_targeted_sources"],
    completionConditions: [
      "entity_identity_consistent",
      "target_field_has_traceable_source_or_remains_empty",
      "no_critical_or_high_fact_conflict",
      "field_update_is_quality_improvement",
      "publish_quality_gate_passed"
    ],
    preservationPolicy: {
      keepPublishedEntry: true,
      keepCandidateDraftOnFailure: true,
      keepRejectedSourceAttempts: true,
      archiveEntry: false,
      bypassQualityGate: false
    }
  };
  return {
    ...stablePlan,
    planId: buildPlanId(stablePlan)
  };
}

function resolveRemediationIntent(intents = []) {
  const codes = new Set(intents.map((intent) => intent.code).filter(Boolean));
  if (codes.size === 1 && codes.has("supplement_field_evidence")) {
    return "evidence_lineage_backfill";
  }
  return "targeted_content_repair";
}

function toSectionField(value = "") {
  const field = cleanText(value);
  if (field.startsWith("sections.")) return field.slice("sections.".length);
  const normalized = field.replace(/\.\d+(?:\.|$).*/, "");
  return PROFILE_TO_SECTION[normalized] || PROFILE_TO_SECTION[field] || "";
}

function normalizeIntents(values = []) {
  return (Array.isArray(values) ? values : []).flatMap((intent) => {
    if (!intent || typeof intent !== "object") return [];
    return [{
      code: cleanText(intent.code),
      targetFields: uniqueStrings(intent.targetFields),
      sourceStrategy: cleanText(intent.sourceStrategy)
    }];
  });
}

function normalizeWarnings(values = []) {
  return (Array.isArray(values) ? values : []).flatMap((warning) => {
    if (!warning) return [];
    return [{
      code: cleanText(warning.code || warning.category),
      message: cleanText(warning.message || warning.reason || warning)
    }];
  });
}

function buildPlanId(plan = {}) {
  return `company-remediation:1:${createHash("sha256")
    .update(stableSerialize(plan))
    .digest("hex")
    .slice(0, 24)}`;
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function uniqueStrings(values = []) {
  const list = Array.isArray(values) ? values : [values];
  return Array.from(new Set(list.map(cleanText).filter(Boolean)));
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildCompanyProfileRemediationPlan,
  resolveRemediationIntent,
  toSectionField
};
