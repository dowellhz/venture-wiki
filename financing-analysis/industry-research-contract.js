"use strict";

const INDUSTRY_RESEARCH_CONTRACT_VERSION = "1";
const INDUSTRY_RESEARCH_FRAMEWORK_ID = "industry-research-v2";

const REPORT_MODES = Object.freeze({
  CAPITAL_FLOW: "capital_flow",
  INDUSTRY_RESEARCH: "industry_research"
});

const REPORT_CADENCES = Object.freeze({
  WEEKLY: "weekly",
  MONTHLY: "monthly",
  MID_MONTH: "mid_month"
});

const QUALITY_DECISIONS = Object.freeze({
  PUBLISH: "publish",
  REPAIR: "repair",
  MANUAL_REVIEW: "manual_review"
});

function createIndustryResearchRequest(input = {}) {
  const cadence = normalizeCadence(input.cadence || input.reportKind);
  const variant = normalizeVariant(input.variant);
  const period = normalizePeriod(input.period || input);
  return Object.freeze({
    contractVersion: INDUSTRY_RESEARCH_CONTRACT_VERSION,
    frameworkId: INDUSTRY_RESEARCH_FRAMEWORK_ID,
    cadence,
    variant,
    period,
    events: Array.isArray(input.events) ? input.events.filter(Boolean) : [],
    financingGrowth: objectOrNull(input.financingGrowth),
    investmentThemes: objectOrNull(input.investmentThemes),
    priorTheses: Array.isArray(input.priorTheses) ? input.priorTheses.filter(Boolean) : [],
    taxonomyVersion: cleanText(input.taxonomyVersion) || "unversioned",
    inputRevision: cleanText(input.inputRevision),
    generatedAt: cleanText(input.generatedAt) || new Date().toISOString()
  });
}

function createIndustryReportQualityDecision({
  decision,
  policyVersion,
  blockingFindings = [],
  warnings = [],
  repairPlan = null,
  inspection = {}
} = {}) {
  const normalizedDecision = Object.values(QUALITY_DECISIONS).includes(decision)
    ? decision
    : QUALITY_DECISIONS.REPAIR;
  return Object.freeze({
    contractVersion: INDUSTRY_RESEARCH_CONTRACT_VERSION,
    decision: normalizedDecision,
    policyVersion: cleanText(policyVersion) || "industry-report-quality-v1",
    blockingFindings: normalizeFindings(blockingFindings),
    warnings: uniqueStrings(warnings),
    repairPlan: repairPlan && typeof repairPlan === "object" ? repairPlan : null,
    inspection: inspection && typeof inspection === "object" ? inspection : {}
  });
}

function normalizeCadence(value = "weekly") {
  const normalized = cleanText(value).toLowerCase();
  if (normalized === REPORT_CADENCES.MONTHLY) return REPORT_CADENCES.MONTHLY;
  if (["mid_month", "mid-month", "monthly_pulse"].includes(normalized)) return REPORT_CADENCES.MID_MONTH;
  return REPORT_CADENCES.WEEKLY;
}

function normalizeVariant(value = "compare") {
  const normalized = cleanText(value).toLowerCase();
  if (["us", "usa"].includes(normalized)) return "overseas";
  if (["health", "medical", "biotech", "医疗", "医疗健康"].includes(normalized)) return "healthcare";
  if (["artificial-intelligence", "人工智能"].includes(normalized)) return "ai";
  return normalized || "compare";
}

function normalizePeriod(value = {}) {
  const from = cleanText(value.from || value.fromDate);
  const to = cleanText(value.to || value.toDate);
  if (from && to && from > to) throw new TypeError("industry research period requires from <= to");
  return Object.freeze({ from, to });
}

function normalizeFindings(values = []) {
  return values.filter(Boolean).map((finding, index) => Object.freeze({
    id: cleanText(finding.id) || `finding_${index + 1}`,
    code: cleanText(finding.code) || "unspecified",
    severity: cleanText(finding.severity) || "high",
    message: cleanText(finding.message) || "报告质量未通过",
    section: cleanText(finding.section),
    evidence: cleanText(finding.evidence),
    repairInstruction: cleanText(finding.repairInstruction)
  }));
}

function objectOrNull(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.map(cleanText).filter(Boolean)));
}

function cleanText(value = "") {
  return String(value || "").trim();
}

module.exports = {
  INDUSTRY_RESEARCH_CONTRACT_VERSION,
  INDUSTRY_RESEARCH_FRAMEWORK_ID,
  QUALITY_DECISIONS,
  REPORT_CADENCES,
  REPORT_MODES,
  createIndustryReportQualityDecision,
  createIndustryResearchRequest,
  normalizeCadence,
  normalizeVariant
};
