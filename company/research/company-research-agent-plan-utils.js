"use strict";

const {
  isStartupResearchTargetField,
  startupResearchMethodologySnapshot
} = require("../../shared-company/research/startup-research-methodology.js");

function normalizeResearchPlan(value, companyName, fallback, fieldCoverageService) {
  const modelCoverage = normalizeModelCoverage(value);
  const coverage = fieldCoverageService.mergeCoverage(fallback.coverage, modelCoverage);
  const coverageByField = new Map(coverage.map((item) => [item.field, item]));
  const queries = (Array.isArray(value?.queries) ? value.queries : [])
    .map((item, index) => normalizeModelQuery(item, index, companyName, coverageByField))
    .filter((item) => item.query && item.intendedFields.length)
    .slice(0, 8);
  return {
    engine: "company_deep_research",
    version: 2,
    coverage,
    coverageSummary: fieldCoverageService.summarizeCoverage(coverage),
    gaps: fieldCoverageService.coverageGaps(coverage),
    queries,
    methodology: fallback.methodology || startupResearchMethodologySnapshot()
  };
}

function mergeResearchAgentPlans(plans = [], stopReason = "", fieldCoverageService = null) {
  const normalizedPlans = plans.filter(Boolean);
  const latestCoverage = [...normalizedPlans]
    .reverse()
    .find((plan) => Array.isArray(plan.coverage) && plan.coverage.length)?.coverage || [];
  const gaps = [];
  const queries = [];
  for (const plan of normalizedPlans) {
    for (const gap of plan.gaps || []) gaps.push({ ...gap, round: plan.round });
    for (const query of plan.queries || []) queries.push({ ...query, round: plan.round });
  }
  return {
    engine: "company_deep_research",
    version: 2,
    rounds: normalizedPlans.filter((plan) => Number.isFinite(plan.round)).length,
    coverage: latestCoverage,
    coverageSummary: fieldCoverageService
      ? fieldCoverageService.summarizeCoverage(latestCoverage)
      : latestCoverageSummary(normalizedPlans),
    gaps,
    queries,
    methodology: normalizedPlans.find((plan) => plan.methodology)?.methodology
      || startupResearchMethodologySnapshot(),
    stopReason
  };
}

function buildResearchSeedPlan(researchPlan = {}) {
  if (researchPlan?.engine !== "company_deep_research") {
    return { coverage: [], gaps: [], queries: [] };
  }
  const coverage = Array.isArray(researchPlan.coverage) ? researchPlan.coverage : [];
  const gaps = (Array.isArray(researchPlan.gaps) ? researchPlan.gaps : [])
    .map((item) => ({
      field: String(item.field || item.section || item.group || "").trim(),
      section: String(item.field || item.section || item.group || "").trim(),
      status: normalizeStatus(item.status),
      reason: String(item.reason || "").trim().slice(0, 200),
      source: "company_research_plan"
    }))
    .filter((item) => item.section);
  const queries = (Array.isArray(researchPlan.queries) ? researchPlan.queries : [])
    .map((item, index) => ({
      ...item,
      id: String(item.id || item.queryId || `seed:${index + 1}`),
      queryId: String(item.queryId || item.id || `seed:${index + 1}`),
      section: String(item.section || item.group || "").trim(),
      intendedFields: uniqueStrings(item.intendedFields || item.fields || item.field || item.section),
      mode: item.mode === "conflict_resolution" ? "conflict_resolution" : "evidence_gap",
      queryTerms: normalizeQueryTerms(item.queryTerms),
      query: String(item.query || item).trim(),
      source: item.source || "company_research_plan"
    }))
    .filter((item) => item.query)
    .slice(0, 8);
  return { coverage, gaps, queries };
}

function selectUnseenResearchQueries(queries = [], seenQueries, limit) {
  const selected = [];
  for (const item of queries) {
    const key = normalizeQueryKey(item.query);
    if (!key || seenQueries.has(key)) continue;
    seenQueries.add(key);
    selected.push(item);
    if (selected.length >= limit) break;
  }
  return selected;
}

function formatResearchPages(pages, offset = 0) {
  return (pages || [])
    .map((page, index) => [
      `[R${offset + index + 1}] ${page.title || page.url || "补充网页来源"}`,
      page.intendedFields?.length ? `目标栏目：${page.intendedFields.join("、")}` : "",
      page.section ? `检索主题：${page.section}` : "",
      page.query ? `检索词：${page.query}` : "",
      page.url ? `URL：${page.url}` : "",
      page.rawText || ""
    ].filter(Boolean).join("\n"))
    .join("\n\n");
}

function researchPlanHasNoActionableGaps(plan) {
  if (Array.isArray(plan?.coverage) && plan.coverage.length) {
    return plan.coverage.every((item) => item.status === "sufficient");
  }
  const gaps = Array.isArray(plan?.gaps) ? plan.gaps : [];
  return gaps.length > 0 && gaps.every((item) => item.status === "sufficient");
}

function dedupeResearchQueries(queries = []) {
  const seen = new Set();
  return queries.filter((item) => {
    const key = normalizeQueryKey(item?.query || item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueStrings(values) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

function boundedInt(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(value, 10);
  const effective = Number.isFinite(parsed) ? parsed : fallback;
  return Math.max(minimum, Math.min(maximum, effective));
}

function emptyCoverageSummary() {
  return {
    total: 0,
    sufficient: 0,
    weak: 0,
    missing: 0,
    conflicted: 0,
    actionable: 0,
    coverageRate: 0
  };
}

function normalizeModelCoverage(value = {}) {
  const rawCoverage = Array.isArray(value.coverage)
    ? value.coverage
    : (Array.isArray(value.gaps) ? value.gaps : []);
  return rawCoverage
    .map((item) => ({
      field: String(item?.field || item?.section || "").trim(),
      status: normalizeStatus(item?.status),
      reason: String(item?.reason || "").trim().slice(0, 200),
      sourceCount: readNonNegativeInt(item?.sourceCount ?? item?.evidenceCount),
      evidenceCount: readNonNegativeInt(item?.evidenceCount ?? item?.sourceCount),
      evidenceUrls: normalizeHttpUrls(item?.evidenceUrls || item?.urls)
    }))
    .filter((item) => item.field);
}

function normalizeModelQuery(item, index, companyName, coverageByField) {
  const section = String(item?.section || item?.group || "").trim();
  const intendedFields = uniqueStrings([
    ...(Array.isArray(item?.intendedFields) ? item.intendedFields : []),
    ...(item?.field ? [item.field] : []),
    ...(coverageByField.has(section) ? [section] : [])
  ]).filter((field) => (
    coverageByField.has(field)
    && coverageByField.get(field).status !== "sufficient"
  ));
  const startupResearchTargeted = intendedFields.some(isStartupResearchTargetField);
  const methodology = startupResearchTargeted ? startupResearchMethodologySnapshot() : null;
  const group = startupResearchTargeted
    ? "moat_competition"
    : String(item?.group || section || "coverage");
  return {
    id: String(item?.id || `model:${index + 1}`),
    queryId: String(item?.queryId || item?.id || `model:${index + 1}`),
    key: String(item?.key || section || `检索${index + 1}`),
    group,
    researchGroup: startupResearchTargeted
      ? group
      : String(item?.researchGroup || item?.group || section || "coverage"),
    section,
    intendedFields,
    mode: item?.mode === "conflict_resolution" ? "conflict_resolution" : "evidence_gap",
    queryTerms: normalizeQueryTerms(item?.queryTerms),
    priority: normalizePriority(item?.priority),
    query: ensureCompanyInQuery(companyName, String(item?.query || "").trim()),
    source: "ai_field_coverage",
    methodology: methodology?.id || "",
    evidenceRoles: methodology?.evidenceRoles || []
  };
}

function normalizeQueryTerms(values = []) {
  return (Array.isArray(values) ? values : [])
    .map((item) => ({
      value: String(item?.value || item?.term || "").replace(/\s+/g, " ").trim(),
      status: String(item?.status || "hypothesis").trim().toLowerCase(),
      kind: String(item?.kind || item?.type || "").trim(),
      sourceUrl: String(item?.sourceUrl || item?.url || "").trim(),
      evidenceQuote: String(item?.evidenceQuote || item?.quote || "").replace(/\s+/g, " ").trim()
    }))
    .filter((item) => item.value);
}

function normalizeStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (status === "conflict") return "conflicted";
  return ["missing", "weak", "sufficient", "conflicted"].includes(status)
    ? status
    : "weak";
}

function normalizePriority(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function ensureCompanyInQuery(companyName, query) {
  if (!query) return "";
  const compactCompany = companyName.replace(/\s+/g, "");
  const compactQuery = query.replace(/\s+/g, "");
  return compactQuery.includes(compactCompany) ? query : `${companyName} ${query}`;
}

function normalizeQueryKey(query) {
  return String(query || "").toLowerCase().replace(/\s+/g, "");
}

function normalizeHttpUrls(values) {
  return uniqueStrings(values).filter((value) => /^https?:\/\//i.test(value)).slice(0, 6);
}

function readNonNegativeInt(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function latestCoverageSummary(plans = []) {
  return [...plans].reverse().find((plan) => plan.coverageSummary)?.coverageSummary
    || emptyCoverageSummary();
}

module.exports = {
  boundedInt,
  buildResearchSeedPlan,
  dedupeResearchQueries,
  emptyCoverageSummary,
  formatResearchPages,
  mergeResearchAgentPlans,
  normalizeResearchPlan,
  researchPlanHasNoActionableGaps,
  selectUnseenResearchQueries,
  uniqueStrings
};
