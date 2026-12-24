"use strict";

const {
  QUERY_GROUPS,
  createCompanyResearchFieldCoverageService
} = require("./company-research-field-coverage-service.js");
const {
  startupResearchMethodologySnapshot
} = require("../../shared-company/research/startup-research-methodology.js");

function createCompanyResearchPlanService({
  maxQueries = 8,
  fieldCoverageService = createCompanyResearchFieldCoverageService()
} = {}) {
  function buildResearchPlan({
    companyName = "",
    material = {},
    existingEntry = null
  } = {}) {
    const name = String(companyName || material.companyName || existingEntry?.title || "").trim();
    const coverage = fieldCoverageService.assessCoverage({ material, existingEntry });
    const summary = fieldCoverageService.summarizeCoverage(coverage);
    const queries = fieldCoverageService.buildGapQueries(name, coverage, { maxQueries });
    const hasUploadedText = normalizeText(material.text).length >= 120;
    return {
      engine: "company_deep_research",
      version: 2,
      companyName: name,
      generatedAt: new Date().toISOString(),
      coverage,
      coverageSummary: summary,
      groups: buildGroupPlans(coverage, queries),
      gaps: fieldCoverageService.coverageGaps(coverage),
      queries,
      stopReason: summary.actionable === 0 ? "coverage_sufficient" : "",
      sourceStrategy: hasUploadedText ? "upload-first" : "public-first",
      methodology: startupResearchMethodologySnapshot()
    };
  }

  function mergeResearchPlans(basePlan = {}, supplementalPlan = {}) {
    const coverage = fieldCoverageService.mergeCoverage(
      basePlan.coverage,
      supplementalPlan.coverage
    );
    const coverageSummary = fieldCoverageService.summarizeCoverage(coverage);
    const supplementalQueries = Array.isArray(supplementalPlan.queries)
      ? supplementalPlan.queries
      : [];
    const queries = dedupeBy(
      [...supplementalQueries, ...(basePlan.queries || [])],
      (item) => normalizeQuery(item.query || item)
    ).slice(0, maxQueries);
    return {
      ...basePlan,
      supplemental: supplementalPlan && Object.keys(supplementalPlan).length
        ? supplementalPlan
        : null,
      coverage,
      coverageSummary,
      gaps: fieldCoverageService.coverageGaps(coverage),
      queries,
      groups: buildGroupPlans(coverage, queries),
      methodology: basePlan.methodology || startupResearchMethodologySnapshot(),
      stopReason: supplementalPlan.stopReason
        || (coverageSummary.actionable === 0 ? "coverage_sufficient" : basePlan.stopReason || "")
    };
  }

  function buildGroupPlans(coverage = [], queries = []) {
    const coverageByField = new Map(coverage.map((item) => [item.field, item]));
    return QUERY_GROUPS.map((group) => {
      const fields = group.fields.map((field) => coverageByField.get(field)).filter(Boolean);
      const status = groupStatus(fields);
      return {
        key: group.key,
        label: group.label,
        fields: group.fields,
        priority: group.priority,
        status,
        reason: groupReason(status, fields),
        queries: queries.filter((query) => query.group === group.key)
      };
    });
  }

  return { buildResearchPlan, mergeResearchPlans };
}

function groupStatus(fields = []) {
  if (fields.some((item) => item.status === "conflicted")) return "conflicted";
  if (fields.every((item) => item.status === "sufficient")) return "sufficient";
  if (fields.some((item) => item.status === "missing")) return "missing";
  return "weak";
}

function groupReason(status, fields = []) {
  const actionable = fields.filter((item) => item.status !== "sufficient").map((item) => item.field);
  if (status === "sufficient") return "组内核心字段已有充分结构化证据";
  if (status === "conflicted") return `存在证据冲突：${actionable.join("、")}`;
  if (status === "missing") return `缺少字段证据：${actionable.join("、")}`;
  return `字段证据仍需补强：${actionable.join("、")}`;
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeQuery(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function dedupeBy(items = [], keyFn) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyFn(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  createCompanyResearchPlanService,
  GROUPS: QUERY_GROUPS
};
