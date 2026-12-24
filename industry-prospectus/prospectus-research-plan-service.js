"use strict";

const { singleLine, hashDocumentValue } = require("../shared/document-analysis-utils.js");
const { resolveProspectusIndustryPlaybook } = require("./prospectus-industry-playbook-service.js");
const {
  ensureMinimumGroundedClaims,
  groundProspectusClaims
} = require("./prospectus-claim-grounding-service.js");
const { resolveProspectusSearchIdentity } = require("./prospectus-company-identity-service.js");
const {
  buildProspectusCoverageQueries,
  ensureProspectusResearchCoverage
} = require("./prospectus-research-coverage-service.js");

const MAX_RESEARCH_QUERIES = 14;

function normalizeDueDiligencePlan(value = {}, metadata = {}, parsedProspectus = null) {
  const company = resolveProspectusSearchIdentity(metadata).primaryName;
  const playbook = resolveProspectusIndustryPlaybook(value.sectorKey);
  const normalizedClaims = normalizeClaims(value.materialClaims || value.claims, company);
  const grounded = groundProspectusClaims(normalizedClaims, parsedProspectus?.pages || []);
  const claims = parsedProspectus?.pages?.length
    ? ensureMinimumGroundedClaims(grounded.claims, company)
    : grounded.claims;
  const requestedQueries = (Array.isArray(value.queries) ? value.queries : []).map((item, index) => {
    const raw = singleLine(item?.query);
    const query = company && raw && !raw.includes(company) ? `${company} ${raw}` : raw;
    return {
      id: singleLine(item?.id) || `query_${index + 1}`,
      coverageKey: singleLine(item?.coverageKey).toLowerCase(),
      lane: normalizeLane(item?.lane || item?.section),
      section: singleLine(item?.section || item?.lane),
      artifactType: normalizeArtifactType(item?.artifactType),
      sourceScope: ["entity", "industry"].includes(item?.sourceScope) ? item.sourceScope : "",
      claimIds: normalizeStringList(item?.claimIds).filter((id) => claims.some((claim) => claim.id === id)),
      query,
      rationale: singleLine(item?.rationale).slice(0, 300),
      priority: normalizePriority(item?.priority)
    };
  }).filter((item) => item.query).sort(sortByPriority);
  const queries = ensureBaselineResearchQueries(requestedQueries, company, claims);
  return {
    sectorKey: playbook.key,
    sectorLabel: playbook.label,
    sectorRationale: singleLine(value.sectorRationale).slice(0, 500),
    materialClaims: claims,
    claimGrounding: {
      verifiedCount: claims.filter((claim) => claim.grounding?.status === "verified").length,
      researchQuestionCount: claims.filter((claim) => claim.claimType === "research_question").length,
      rejectedCount: grounded.rejected.length,
      rejected: grounded.rejected
    },
    gaps: normalizeGaps(value.gaps),
    queries,
    searchBudget: buildSearchBudget(queries),
    playbook
  };
}

function buildFallbackDueDiligencePlan(metadata = {}, sectorKey = "generic") {
  const company = resolveProspectusSearchIdentity(metadata).primaryName || "目标公司";
  const playbook = resolveProspectusIndustryPlaybook(sectorKey);
  const claims = [
    createClaim(company, "product", "核心产品是否形成可收费、可复制的收入与壁垒", "high"),
    createClaim(company, "financial", "收入增长是否转化为现金流和可持续利润", "critical"),
    createClaim(company, "competition", "市场地位是否在合理竞争口径下仍然成立", "high"),
    createClaim(company, "valuation", "上市前估值及拟议发行估值是否有业绩支撑", "critical")
  ];
  const laneQueries = buildProspectusCoverageQueries(company, claims);
  return normalizeDueDiligencePlan({
    sectorKey: playbook.key,
    sectorRationale: "模型规划不可用，使用通用尽调剧本并在报告中降低置信度。",
    materialClaims: claims,
    gaps: laneQueries.map((item) => ({ section: item.section, reason: `需要外部搜索补齐${item.section}` })),
    queries: laneQueries
  }, metadata);
}

function ensureBaselineResearchQueries(queries = [], company = "目标公司", claims = []) {
  return ensureProspectusResearchCoverage(queries, company, claims, MAX_RESEARCH_QUERIES);
}

function buildBaselineResearchQueries(company = "目标公司") {
  return buildProspectusCoverageQueries(company).map((item) => [item.lane, item.artifactType, item.query]);
}

function normalizeClaims(values, company) {
  return (Array.isArray(values) ? values : []).map((item, index) => {
    const statement = singleLine(item?.statement || item?.claim).slice(0, 700);
    return {
      id: singleLine(item?.id) || hashDocumentValue(`${company}:${index}:${statement}`, "claim"),
      category: singleLine(item?.category || "other").toLowerCase(),
      statement,
      prospectusPages: normalizePageList(item?.prospectusPages || item?.pages),
      prospectusQuote: singleLine(item?.prospectusQuote || item?.quote).slice(0, 900),
      importance: normalizePriority(item?.importance),
      verificationGoal: singleLine(item?.verificationGoal || item?.rationale).slice(0, 500),
      claimType: item?.claimType === "research_question" ? "research_question" : "prospectus_fact",
      grounding: item?.grounding && typeof item.grounding === "object" ? item.grounding : undefined
    };
  }).filter((item) => item.statement).slice(0, 16);
}

function createClaim(company, category, statement, importance) {
  return {
    category,
    statement: `${company}：${statement}`,
    importance,
    prospectusPages: [],
    prospectusQuote: "",
    verificationGoal: statement,
    claimType: "research_question",
    grounding: { status: "research_question", reason: "确定性尽调问题，不是公司事实或公司声明" }
  };
}

function normalizeGaps(values) {
  return (Array.isArray(values) ? values : []).map((item) => ({
    section: singleLine(item?.section || item?.lane),
    reason: singleLine(item?.reason).slice(0, 300)
  })).filter((item) => item.section).slice(0, 16);
}

function normalizeStringList(value) {
  return (Array.isArray(value) ? value : []).map(singleLine).filter(Boolean);
}

function normalizePageList(value) {
  return Array.from(new Set((Array.isArray(value) ? value : []).map(Number).filter((page) => Number.isInteger(page) && page > 0))).slice(0, 20);
}

function normalizeLane(value) {
  const lane = singleLine(value).toLowerCase().replace(/[\s-]+/g, "_");
  return lane || "other";
}

function normalizeArtifactType(value) {
  const type = singleLine(value).toLowerCase().replace(/[\s-]+/g, "_");
  return type || "web_source";
}

function normalizePriority(value) {
  const priority = singleLine(value).toLowerCase();
  return ["critical", "high", "medium", "low"].includes(priority) ? priority : "medium";
}

function sortByPriority(left, right) {
  const scores = { critical: 4, high: 3, medium: 2, low: 1 };
  return scores[right.priority] - scores[left.priority];
}

function buildSearchBudget(queries) {
  const byLane = {};
  for (const query of queries) byLane[query.lane] = (byLane[query.lane] || 0) + 1;
  return { totalQueries: queries.length, maxResultsPerQuery: 5, byLane };
}

module.exports = {
  MAX_RESEARCH_QUERIES,
  buildBaselineResearchQueries,
  ensureBaselineResearchQueries,
  normalizeDueDiligencePlan,
  buildFallbackDueDiligencePlan
};
