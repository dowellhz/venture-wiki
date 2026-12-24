"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const { singleLine } = require("../shared/document-analysis-utils.js");
const { buildProspectusResearchPlanPrompt } = require("./prospectus-analysis-report-builder.js");
const {
  filterProspectusExternalSources,
  resolveProspectusSearchIdentity
} = require("./prospectus-company-identity-service.js");
const { toSimplifiedChinese } = require("../shared/chinese-text-normalizer.js");
const {
  normalizeDueDiligencePlan,
  buildFallbackDueDiligencePlan,
  MAX_RESEARCH_QUERIES
} = require("./prospectus-research-plan-service.js");
const { enrichProspectusSourceQuality } = require("./prospectus-source-quality-service.js");
const {
  classifyProspectusExternalSource
} = require("./prospectus-external-evidence-policy-service.js");
const {
  assignProspectusCitationIds
} = require("./prospectus-external-source-format-service.js");
const {
  createProspectusSearchProgressTracker
} = require("./prospectus-analysis-progress-service.js");

function createProspectusExternalResearchService({
  structuredJsonModelService = null,
  searchService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function researchProspectus(input = {}, context = {}) {
    const metadata = input.metadata || input.parsedProspectus?.metadata || {};
    context.reportProgress?.({
      stage: "prospectus-research-plan",
      stageIndex: 3,
      message: "正在制定招股书分栏目外部补证计划。",
      detail: "结构化模型会规划补充招股书披露、支持或推翻公司叙事的外部证据检索。",
      monitor: { kind: "prospectus", activity: "research_plan", method: "structured_json_model" }
    });
    const researchPlan = await planExternalResearch(input, context);
    reportPlanComplete(researchPlan, context);
    const externalSources = await executeResearchPlan(researchPlan, metadata, context);
    return { researchPlan, externalSources };
  }

  async function planExternalResearch(input, context) {
    const metadata = input.metadata || input.parsedProspectus?.metadata || {};
    const fallback = withPlanGeneration(buildFallbackDueDiligencePlan(metadata), {
      status: "degraded",
      method: "deterministic_fallback",
      reason: "结构化研究规划服务不可用",
      generatedAt: now()
    });
    if (!structuredJsonModelService?.generateJson) return fallback;
    try {
      const result = await structuredJsonModelService.generateJson({
        label: "招股书分栏目外部补证计划",
        operation: "prospectus_research_plan",
        checkpointVersion: "prospectus-research-plan-v1",
        prompt: buildProspectusResearchPlanPrompt(input),
        timeoutMs: 90000,
        maxTokens: 7000,
        usageType: "联网检索",
        auditMeta: { companyName: metadata.companyName || "" }
      }, context);
      if (!result.ok) throw new Error(result.error || "招股书研究计划模型失败");
      const plan = normalizeDueDiligencePlan(result.value, metadata, input.parsedProspectus);
      return plan.queries.length ? withPlanGeneration(plan, {
        status: "complete",
        method: "structured_json_model",
        model: result.model || "",
        generatedAt: now()
      }) : fallback;
    } catch (error) {
      await audit.record("industry.prospectus.research_plan.fallback", {
        companyName: metadata.companyName || "",
        reason: error.message || String(error)
      });
      return fallback;
    }
  }

  async function executeResearchPlan(plan = {}, metadata = {}, context = {}) {
    if (!searchService?.search) return [];
    const queries = (plan.queries || []).slice(0, MAX_RESEARCH_QUERIES);
    if (!queries.length) return [];
    reportSearchStart(queries, context);
    const tracker = createProspectusSearchProgressTracker({ reportProgress: context.reportProgress, totalQueries: queries.length });
    const settled = await Promise.allSettled(queries.map((item) => executeSearchQuery(item, metadata, tracker)));
    const candidates = dedupeExternalSources(
      settled.flatMap((item) => item.status === "fulfilled" ? item.value : []),
      queries.length * 5
    );
    const sources = assignProspectusCitationIds(filterProspectusExternalSources(candidates, metadata)
      .slice(0, 20)
      .map(enrichProspectusSourceQuality)
      .map((source) => ({
        ...source,
        evidencePolicy: classifyProspectusExternalSource(source)
      })));
    tracker.complete({ acceptedSourceCount: sources.length, rejectedSourceCount: candidates.length - sources.length });
    await audit.record("industry.prospectus.agentic_search.complete", {
      companyName: metadata.companyName || "",
      queryCount: queries.length,
      sourceCount: sources.length,
      rejectedEntityMismatchCount: candidates.length - sources.length,
      acceptedSingleSourceContentCount: sources.filter((source) => source.evidencePolicy?.singleSourceUsable).length,
      highRiskSourceCount: sources.filter((source) => source.evidencePolicy?.riskLevel === "high").length
    });
    return sources;
  }

  async function executeSearchQuery(item, metadata, tracker) {
    try {
      const identity = resolveProspectusSearchIdentity(metadata);
      const result = await searchService.search({
        query: normalizeSearchQuery(item.query, identity),
        subject: identity.primaryName || item.query,
        scope: "web",
        region: "cn",
        limit: 5,
        minParsedTextLength: 160,
        strictSubjectMatch: item.sourceScope !== "industry"
      });
      const sources = (result.results || []).map((source) => enrichSearchSource(source, item));
      tracker.report(item, { ok: true, candidateCount: sources.length });
      return sources;
    } catch (error) {
      tracker.report(item, { ok: false, error: error?.message || String(error || "") });
      throw error;
    }
  }

  return { researchProspectus, planExternalResearch, executeResearchPlan };
}

function withPlanGeneration(plan = {}, generation = {}) {
  return { ...plan, generation: { ...generation } };
}

function reportPlanComplete(researchPlan, context) {
  const degraded = researchPlan.generation?.status === "degraded";
  const grounding = researchPlan.claimGrounding || {};
  context.reportProgress?.({
    stage: "prospectus-research-plan",
    stageIndex: 3,
    status: degraded ? "warning" : "success",
    message: degraded ? `分栏目外部补证计划使用确定性降级模板：${researchPlan.queries.length} 项检索。` : `分栏目外部补证计划完成：${researchPlan.queries.length} 项检索。`,
    detail: `${researchPlan.materialClaims?.length || 0} 项可用主张（原文核验 ${grounding.verifiedCount || 0}，研究问题 ${grounding.researchQuestionCount || 0}）；生成前拒绝 ${grounding.rejectedCount || 0} 项无原文支撑主张；${researchPlan.gaps?.length || 0} 项证据缺口。`,
    monitor: {
      kind: "prospectus",
      activity: "research_plan",
      queryCount: researchPlan.queries.length,
      materialClaimCount: researchPlan.materialClaims?.length || 0,
      groundedClaimCount: grounding.verifiedCount || 0,
      researchQuestionCount: grounding.researchQuestionCount || 0,
      rejectedClaimCount: grounding.rejectedCount || 0,
      evidenceGapCount: researchPlan.gaps?.length || 0,
      method: researchPlan.generation?.method || "",
      degraded
    }
  });
}

function reportSearchStart(queries, context) {
  context.reportProgress?.({
    stage: "prospectus-agentic-search",
    stageIndex: 3,
    message: `正在执行 ${queries.length} 项招股书外部补证。`,
    detail: queries.map((item) => item.section).filter(Boolean).join("、"),
    monitor: { kind: "prospectus", activity: "external_search", totalQueries: queries.length, completedQueries: 0 }
  });
}

function enrichSearchSource(source, item) {
  return {
    ...source,
    lane: item.lane,
    section: item.section,
    artifactType: item.artifactType,
    coverageKey: item.coverageKey || "",
    sourceScope: item.sourceScope === "industry" ? "industry" : "entity",
    claimIds: item.claimIds || [],
    query: item.query,
    rationale: item.rationale || "",
    queryPriority: item.priority
  };
}

function normalizeSearchQuery(query = "", identity = {}) {
  let normalized = toSimplifiedChinese(singleLine(query));
  for (const alias of identity.aliases || []) {
    if (alias && normalized.includes(alias)) normalized = normalized.replace(alias, identity.primaryName);
  }
  return singleLine(normalized);
}

function buildFallbackResearchPlan(metadata = {}) {
  return buildFallbackDueDiligencePlan(metadata);
}

function normalizeResearchPlan(value = {}, companyName = "") {
  return normalizeDueDiligencePlan(value, { companyName, companySearchName: companyName });
}

function dedupeExternalSources(sources = [], limit = 20) {
  const byUrl = new Map();
  for (const source of sources) {
    const url = singleLine(source?.url);
    if (!url) continue;
    const current = byUrl.get(url);
    byUrl.set(url, current ? mergeExternalSourceCoverage(current, source) : withExternalSourceCoverage(source));
  }
  return Array.from(byUrl.values())
    .sort(compareExternalSourceQuality)
    .slice(0, limit);
}

function compareExternalSourceQuality(left, right) {
  const tierRank = { A: 4, B: 3, C: 2, D: 1 };
  const leftQuality = enrichProspectusSourceQuality(left);
  const rightQuality = enrichProspectusSourceQuality(right);
  return (tierRank[rightQuality.sourceTier] || 0) - (tierRank[leftQuality.sourceTier] || 0)
    || Number(right.confidence || 0) - Number(left.confidence || 0);
}

function mergeExternalSourceCoverage(current = {}, candidate = {}) {
  const preferred = Number(candidate.confidence || 0) > Number(current.confidence || 0) ? candidate : current;
  return withExternalSourceCoverage({
    ...preferred,
    lanes: uniqueSourceValues(current.lanes, current.lane, candidate.lanes, candidate.lane),
    sections: uniqueSourceValues(current.sections, current.section, candidate.sections, candidate.section),
    coverageKeys: uniqueSourceValues(current.coverageKeys, current.coverageKey, candidate.coverageKeys, candidate.coverageKey),
    artifactTypes: uniqueSourceValues(current.artifactTypes, current.artifactType, candidate.artifactTypes, candidate.artifactType),
    claimIds: uniqueSourceValues(current.claimIds, candidate.claimIds)
  });
}

function withExternalSourceCoverage(source = {}) {
  return {
    ...source,
    lanes: uniqueSourceValues(source.lanes, source.lane),
    sections: uniqueSourceValues(source.sections, source.section),
    coverageKeys: uniqueSourceValues(source.coverageKeys, source.coverageKey),
    artifactTypes: uniqueSourceValues(source.artifactTypes, source.artifactType),
    claimIds: uniqueSourceValues(source.claimIds)
  };
}

function uniqueSourceValues(...values) {
  return Array.from(new Set(values.flatMap((value) => Array.isArray(value) ? value : [value]).map(singleLine).filter(Boolean)));
}

module.exports = {
  createProspectusExternalResearchService,
  buildFallbackResearchPlan,
  normalizeResearchPlan,
  dedupeExternalSources
};
