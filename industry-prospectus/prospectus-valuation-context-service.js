"use strict";

const { clipDocumentText, singleLine } = require("../shared/document-analysis-utils.js");

const VALUATION_CONTEXT_CATEGORIES = new Set([
  "financial",
  "finance",
  "cash_flow",
  "debt",
  "valuation"
]);

function buildProspectusValuationContext({ researchPlan = {}, researchDossier = {}, moduleReports = [] } = {}) {
  const claims = dedupeClaims([
    ...(researchPlan.materialClaims || []),
    ...(researchDossier.claims || [])
  ].filter((claim) => VALUATION_CONTEXT_CATEGORIES.has(String(claim?.category || "").toLowerCase())));
  const claimIds = new Set(claims.map((claim) => claim.id).filter(Boolean));
  const evidence = (researchDossier.evidence || [])
    .filter((item) => (item.claimIds || []).some((id) => claimIds.has(id)))
    .map(normalizeEvidence)
    .slice(0, 20);
  const financialModule = (moduleReports || []).find((module) => module?.key === "financial_quality");
  return {
    claims,
    evidence,
    valuationScenarios: (researchDossier.valuationScenarios || []).map(normalizeScenario).slice(0, 3),
    valuationEvidence: researchDossier.valuationEvidence || {},
    valuationModel: researchDossier.valuationModel || null,
    valuationDiagnostics: Array.isArray(researchDossier.valuationDiagnostics) ? researchDossier.valuationDiagnostics : [],
    financialModuleExcerpt: clipDocumentText(financialModule?.report || "", 8000),
    sourceBoundary: "招股书收入和财务数字是事实锚点；情景增速和倍数属于系统敏感性假设；隐含价值只采用 valuationModel 的程序计算结果，不采用自由文本 impliedValue，也不在缺少汇率及日期时换算币种。"
  };
}

function collectProspectusValuationPages(researchPlan = {}, researchDossier = {}) {
  const context = buildProspectusValuationContext({ researchPlan, researchDossier });
  const pages = [];
  for (const claim of context.claims) {
    pages.push(...(claim.prospectusPages || []), claim.grounding?.page);
  }
  for (const evidence of context.evidence) pages.push(evidence.prospectusPage);
  for (const benchmark of context.valuationEvidence.multipleBenchmarks || []) {
    pages.push(...(benchmark.prospectusPages || []));
  }
  for (const shareClass of context.valuationEvidence.marketSnapshot?.shareClasses || []) {
    pages.push(shareClass.prospectusPage);
  }
  return Array.from(new Set(pages.map(Number).filter((page) => Number.isInteger(page) && page > 0)));
}

function dedupeClaims(claims = []) {
  const seen = new Set();
  const output = [];
  for (const claim of claims) {
    const normalized = normalizeClaim(claim);
    const key = normalized.id || `${normalized.category}:${normalized.statement}`;
    if (!normalized.statement || seen.has(key)) continue;
    seen.add(key);
    output.push(normalized);
  }
  return output.slice(0, 16);
}

function normalizeClaim(claim = {}) {
  return {
    id: singleLine(claim.id),
    category: singleLine(claim.category).toLowerCase(),
    statement: singleLine(claim.statement || claim.claim),
    status: singleLine(claim.status),
    confidence: singleLine(claim.confidence),
    prospectusPages: Array.from(new Set((claim.prospectusPages || []).map(Number).filter(Number.isInteger))),
    prospectusQuote: singleLine(claim.prospectusQuote),
    grounding: claim.grounding && typeof claim.grounding === "object" ? {
      page: Number(claim.grounding.page || 0),
      quote: singleLine(claim.grounding.quote),
      status: singleLine(claim.grounding.status)
    } : null,
    caveat: singleLine(claim.caveat)
  };
}

function normalizeEvidence(item = {}) {
  return {
    id: singleLine(item.id),
    claimIds: (item.claimIds || []).map(singleLine).filter(Boolean),
    sourceTier: singleLine(item.sourceTier),
    title: singleLine(item.title),
    url: singleLine(item.url),
    prospectusPage: Number(item.prospectusPage || 0),
    finding: singleLine(item.finding),
    limitation: singleLine(item.limitation)
  };
}

function normalizeScenario(item = {}) {
  return {
    scenario: singleLine(item.scenario).toLowerCase(),
    metric: singleLine(item.metric),
    baseFactId: singleLine(item.baseFactId),
    forecastPeriod: singleLine(item.forecastPeriod),
    revenueGrowthPercent: item.revenueGrowthPercent !== null
      && item.revenueGrowthPercent !== undefined
      && item.revenueGrowthPercent !== ""
      && Number.isFinite(Number(item.revenueGrowthPercent))
      ? Number(item.revenueGrowthPercent)
      : null,
    assumptions: (item.assumptions || []).map(singleLine).filter(Boolean),
    multiple: singleLine(item.multiple),
    multipleBasisIds: (item.multipleBasisIds || []).map(singleLine).filter(Boolean),
    impliedValue: singleLine(item.impliedValue),
    triggers: (item.triggers || []).map(singleLine).filter(Boolean),
    invalidators: (item.invalidators || []).map(singleLine).filter(Boolean)
  };
}

module.exports = {
  VALUATION_CONTEXT_CATEGORIES,
  buildProspectusValuationContext,
  collectProspectusValuationPages
};
