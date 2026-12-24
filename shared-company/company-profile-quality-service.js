"use strict";

const {
  COMPANY_PROFILE_CORE_SECTIONS
} = require("./company-profile-section-contract.js");
const {
  hasSubstantiveSectionValue
} = require("./company-profile-projection-service.js");
const {
  collectWeakPreciseClaimFields
} = require("./evidence/company-precision-evidence-service.js");
const {
  comparableCompanySectionText,
  companySectionOverlap
} = require("../shared/company-section-responsibility.js");

function evaluateCompanyProfileQuality(profile = {}, sections = {}, {
  coreSections = COMPANY_PROFILE_CORE_SECTIONS
} = {}) {
  const warnings = normalizeWarnings(profile.qualityWarnings);
  const intents = [];
  if (!cleanText(profile.identity?.domain)) {
    addWarning(warnings, {
      code: "missing_identity_domain",
      severity: "warning",
      message: "缺少可确认的官网域名。"
    });
    intents.push(remediationIntent(
      "supplement_identity_domain",
      ["identity.website", "identity.domain"],
      "补充并核验公司官网",
      "official_website"
    ));
  }

  const missingSections = coreSections.filter((section) => (
    !hasSubstantiveSectionValue(sections?.[section])
  ));
  if (missingSections.length) {
    addWarning(warnings, {
      code: "missing_core_sections",
      severity: "warning",
      message: `核心栏目待补充：${missingSections.join("、")}。`
    });
    intents.push(remediationIntent(
      "supplement_core_sections",
      missingSections.map((section) => `sections.${section}`),
      "按缺失栏目定点补充来源",
      "field_targeted_sources"
    ));
  }

  const duplicateSections = findDuplicateCompanySections(sections);
  if (duplicateSections.length) {
    addWarning(warnings, {
      code: "duplicate_profile_sections",
      severity: "warning",
      message: `栏目正文重复：${duplicateSections.map((pair) => pair.join(" / ")).join("；")}。`
    });
    intents.push(remediationIntent(
      "separate_duplicate_sections",
      uniqueStrings(duplicateSections.map(selectDuplicateRepairTarget)).map((section) => `sections.${section}`),
      "按栏目语义定点重写重复正文，不改动其他已有内容",
      "existing_and_public_sources"
    ));
  }

  const profileFields = collectProfileFields(profile);
  const weakFields = profileFields.filter((field) => (
    !Array.isArray(field.sourceRefs) || field.sourceRefs.length === 0
  ));
  if (weakFields.length) {
    addWarning(warnings, {
      code: "weak_field_evidence",
      severity: "warning",
      message: `${weakFields.length} 个已有内容的档案字段缺少来源 lineage。`
    });
    intents.push(remediationIntent(
      "supplement_field_evidence",
      weakFields.map((field) => field.path),
      "为已有字段补充可追踪来源",
      "existing_and_public_sources"
    ));
  }

  const weakPreciseClaimFields = collectWeakPreciseClaimFields(profileFields);
  if (weakPreciseClaimFields.length) {
    addWarning(warnings, {
      code: "precise_claim_evidence_weak",
      severity: "warning",
      message: `${weakPreciseClaimFields.length} 个字段包含精确参数、标准或认证声明，但缺少一手来源或独立交叉验证。`
    });
    intents.push(remediationIntent(
      "verify_precise_claims",
      weakPreciseClaimFields.map((field) => field.path),
      "核验精确参数、标准和认证声明；无法核实时保留更稳健的产品类别描述",
      "official_or_independent_sources"
    ));
  }

  const missingCurrencyEvents = (Array.isArray(profile.funding?.canonicalEvents)
    ? profile.funding.canonicalEvents
    : []).filter((event) => (
    cleanText(event?.amount)
      && event.amountCurrencyStatus === "missing"
  ));
  if (missingCurrencyEvents.length) {
    addWarning(warnings, {
      code: "funding_amount_currency_missing",
      severity: "warning",
      message: `${missingCurrencyEvents.length} 条融资金额缺少币种，已保留原始金额且未猜测币种。`
    });
    intents.push(remediationIntent(
      "verify_funding_amount_currency",
      missingCurrencyEvents.map((event) => `funding.canonicalEvents.${event.id}.amount`),
      "核验融资金额币种",
      "funding_primary_sources"
    ));
  }

  return {
    schemaVersion: 1,
    blocking: false,
    warnings,
    remediationIntents: dedupeIntents(intents)
  };
}

function findDuplicateCompanySections(sections = {}, { minLength = 80, overlapThreshold = 0.72 } = {}) {
  const names = [
    "公司定位",
    "核心业务",
    "产品与服务",
    "技术与产品壁垒",
    "经营进展",
    "商业模式",
    "竞争格局与差异化",
    "近期动态",
    "风险与问题",
    "观点"
  ];
  const pairs = [];
  for (let leftIndex = 0; leftIndex < names.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < names.length; rightIndex += 1) {
      const left = comparableSectionText(sections?.[names[leftIndex]]);
      const right = comparableSectionText(sections?.[names[rightIndex]]);
      if (Math.min(left.length, right.length) < minLength) continue;
      const overlap = companySectionOverlap(left, right);
      if (left !== right && overlap < overlapThreshold) continue;
      pairs.push([names[leftIndex], names[rightIndex]]);
    }
  }
  return pairs;
}

function selectDuplicateRepairTarget(pair = []) {
  const priority = ["观点", "竞争格局与差异化", "风险与问题", "近期动态", "商业模式", "经营进展", "技术与产品壁垒", "产品与服务", "核心业务", "公司定位"];
  return priority.find((section) => pair.includes(section)) || pair.at(-1) || "";
}

function comparableSectionText(value) {
  return comparableCompanySectionText(cleanText(value));
}

function collectProfileFields(profile = {}) {
  return [
    ["leadership.ceo", profile.leadership?.ceo],
    ...(Array.isArray(profile.leadership?.founders)
      ? profile.leadership.founders.map((field, index) => [`leadership.founders.${index}`, field])
      : []),
    ["business.introduction", profile.business?.introduction],
    ["business.positioning", profile.business?.positioning],
    ["business.coreBusiness", profile.business?.coreBusiness],
    ["business.products", profile.business?.products],
    ["business.technologyProductMoat", Object(profile.business).technologyProductMoat],
    ["business.businessModel", profile.business?.businessModel],
    ["business.progress", profile.business?.progress],
    ["financials.narrative", profile.financials?.narrative],
    ["assessment.competitionDifferentiation", Object(profile.assessment).competitionDifferentiation],
    ["assessment.risks", profile.assessment?.risks],
    ["assessment.opinion", profile.assessment?.opinion]
  ].flatMap(([path, field]) => (
    field && typeof field === "object" && cleanText(field.value)
      ? [{ path, ...field }]
      : []
  ));
}

function remediationIntent(code, targetFields, reason, sourceStrategy) {
  return {
    code,
    status: "pending",
    blocking: false,
    targetFields: Array.from(new Set(targetFields.filter(Boolean))),
    reason,
    sourceStrategy
  };
}

function normalizeWarnings(values = []) {
  const warnings = [];
  for (const value of Array.isArray(values) ? values : []) {
    addWarning(warnings, value);
  }
  return warnings;
}

function addWarning(warnings, value = {}) {
  const message = cleanText(value?.message || value?.reason || value);
  if (!message || warnings.some((warning) => warning.message === message)) return;
  warnings.push({
    code: cleanText(value?.code || value?.category),
    severity: cleanText(value?.severity) || "warning",
    message
  });
}

function dedupeIntents(intents = []) {
  const seen = new Set();
  return intents.filter((intent) => {
    if (!intent?.code || seen.has(intent.code)) return false;
    seen.add(intent.code);
    return true;
  });
}

function uniqueStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [values]).map(cleanText).filter(Boolean)));
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  collectProfileFields,
  evaluateCompanyProfileQuality,
  findDuplicateCompanySections,
  selectDuplicateRepairTarget
};
