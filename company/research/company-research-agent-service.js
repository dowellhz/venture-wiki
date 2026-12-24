"use strict";

const {
  createCompanyResearchFieldCoverageService
} = require("./company-research-field-coverage-service.js");
const {
  createCompanyResearchSourceScopeService
} = require("./company-research-source-scope-service.js");
const {
  createCompanyResearchEvidenceCoverageService
} = require("./company-research-evidence-coverage-service.js");
const {
  createCompanyResearchIdentityContextService
} = require("./company-research-identity-context-service.js");
const {
  createCompanyResearchQueryPolicyService
} = require("./company-research-query-policy-service.js");
const {
  createResearchAgentPlanningService
} = require("./company-research-agent-planning-service.js");
const {
  boundedInt,
  buildResearchSeedPlan,
  formatResearchPages,
  mergeResearchAgentPlans,
  researchPlanHasNoActionableGaps,
  selectUnseenResearchQueries,
  uniqueStrings
} = require("./company-research-agent-plan-utils.js");

function createResearchAgentService({
  crawlerService,
  getModelConfig,
  appendAuditEvent,
  templates,
  noEvidenceText,
  normalizeWikiText,
  signalWithTimeout,
  isAbortError,
  resolveCrawlerServiceForMaterial = null,
  fieldCoverageService = createCompanyResearchFieldCoverageService(),
  sourceScopeService = createCompanyResearchSourceScopeService(),
  evidenceCoverageService = createCompanyResearchEvidenceCoverageService(),
  identityContextService = createCompanyResearchIdentityContextService(),
  queryPolicyService = createCompanyResearchQueryPolicyService(),
  getRuntimeValue = () => "",
  fetchImpl = (...args) => fetch(...args)
}) {
  const {
    buildFallbackPlan,
    planResearchQueries,
    recordCoverageObservation,
    safeRecordAudit
  } = createResearchAgentPlanningService({
    appendAuditEvent,
    fetchImpl,
    fieldCoverageService,
    getModelConfig,
    getRuntimeValue,
    isAbortError,
    noEvidenceText,
    normalizeWikiText,
    identityContextService,
    queryPolicyService,
    signalWithTimeout,
    templates
  });

  async function enrichCompanyMaterial(material, context = {}) {
    const companyName = String(material.companyName || "").trim();
    if (!companyName) return emptyResearchResult();

    const maxRounds = boundedInt(getRuntimeValue("RESEARCH_AGENT_MAX_ROUNDS"), 2, 1, 3);
    const queriesPerRound = boundedInt(
      getRuntimeValue("RESEARCH_AGENT_QUERIES_PER_ROUND"),
      3,
      1,
      5
    );
    const allPlans = [];
    const allPages = [];
    const seenQueries = new Set();
    const seenUrls = new Set();
    let stopReason = "search_round_budget_exhausted";
    let workingText = normalizeWikiText(material.text || "", { keepParagraphs: true });
    const searchContext = sourceScopeService.buildSearchContext(material, context);
    const companyIdentityContext = context.companyIdentityContext
      || material.companyIdentityContext
      || identityContextService.buildIdentityContext({ companyName, material });

    for (let round = 1; round <= maxRounds; round += 1) {
      const priorPlan = mergeResearchAgentPlans([
        buildResearchSeedPlan(material.researchPlan),
        ...allPlans
      ].filter((plan) => plan.coverage?.length || plan.queries?.length));
      const plan = await planResearchQueries({
        ...material,
        text: workingText,
        researchPlan: priorPlan,
        companyIdentityContext
      }, context);
      const evidenceCoverage = evidenceCoverageService.summarize({
        material,
        pages: [...(material.publicPages || []), ...allPages],
        conflictedEvidenceCount: plan.coverage?.filter((item) => item.status === "conflicted").length
      });
      const plannedQueries = researchPlanHasNoActionableGaps(plan) && !evidenceCoverage.canStop
        ? [...plan.queries, buildEvidenceVerificationQuery(companyName, companyIdentityContext, round)]
        : plan.queries;
      const queries = selectUnseenResearchQueries(plannedQueries, seenQueries, queriesPerRound);
      const roundPlan = { ...plan, round, queries, evidenceCoverage };
      allPlans.push(roundPlan);
      await recordCoverageObservation(companyName, roundPlan, context);

      if (researchPlanHasNoActionableGaps(plan) && evidenceCoverage.canStop) {
        stopReason = "coverage_sufficient";
        break;
      }
      if (!queries.length) {
        stopReason = "no_new_gap_queries";
        break;
      }

      const activeCrawlerService = resolveCrawlerServiceForMaterial
        ? (resolveCrawlerServiceForMaterial(material, context) || crawlerService)
        : crawlerService;
      const fetched = await safeFetchCompanyInfoByQueries(
        activeCrawlerService,
        companyName,
        queries,
        withCurrentRunUrls({
          ...searchContext,
          companyIdentityContext
        }, seenUrls)
      );
      const reviewed = context.reviewCompanyResearchPages
        ? await context.reviewCompanyResearchPages({
            pages: fetched.pages || [],
            actor: `Research Agent 第 ${round} 轮主体审校`
          })
        : { publicPages: fetched.pages || [] };
      const newPages = selectNewResearchPages(
        reviewed.publicPages,
        companyName,
        seenUrls
      );
      if (!newPages.length) {
        stopReason = "no_new_sources";
        break;
      }
      const pageOffset = allPages.length;
      allPages.push(...newPages);
      workingText = [
        workingText,
        formatResearchPages(newPages, pageOffset)
      ].filter(Boolean).join("\n\n");
    }

    const usablePages = allPages.slice(0, 12);
    const text = formatResearchPages(usablePages, 0);
    const mergedPlan = mergeResearchAgentPlans(allPlans, stopReason, fieldCoverageService);
    mergedPlan.evidenceCoverage = evidenceCoverageService.summarize({
      material,
      pages: [...(material.publicPages || []), ...usablePages],
      conflictedEvidenceCount: mergedPlan.coverage?.filter((item) => item.status === "conflicted").length
    });
    await safeRecordAudit("research.search.completed", {
      actor: "Research Agent",
      companyName,
      stopReason,
      rounds: mergedPlan.rounds,
      searches: allPlans.filter((plan) => plan.queries?.length).length,
      pages: usablePages.length,
      coverage: mergedPlan.coverageSummary,
      evidenceCoverage: mergedPlan.evidenceCoverage
    }, context);

    return {
      plan: mergedPlan,
      urls: Array.from(new Set(usablePages.map((page) => page.url).filter(Boolean))),
      pages: usablePages,
      text
    };
  }

  async function safeFetchCompanyInfoByQueries(activeCrawlerService, companyName, queries, context) {
    try {
      return await activeCrawlerService.fetchCompanyInfoByQueries(companyName, queries, context);
    } catch (error) {
      if (isAbortError(error)) throw error;
      await appendAuditEvent("research.search.failure", {
        actor: "Research Agent",
        companyName,
        queries: queries.map((item) => item.query || item),
        intendedFields: uniqueStrings(queries.flatMap((item) => item.intendedFields || [])),
        reason: error.message
      });
      context.reportProgress?.({
        stage: "public-enrichment",
        stageIndex: 1,
        message: "补充检索暂时失败，继续使用已有资料。",
        detail: error.message
      });
      return { urls: [], pages: [], text: "" };
    }
  }

  return { enrichCompanyMaterial, planResearchQueries, buildFallbackPlan };
}

function buildEvidenceVerificationQuery(companyName, identityContext, round) {
  const businessAnchors = (identityContext?.verifiedBusinessAnchors || []).slice(0, 2);
  return {
    id: `evidence-verification:${round}`,
    queryId: `evidence-verification:${round}`,
    key: "证据核验",
    group: "identity_discovery",
    researchGroup: "identity_discovery",
    section: "主体与业务证据核验",
    intendedFields: ["公司简介", "公司定位", "核心业务", "产品与服务"],
    priority: 110,
    mode: "evidence_gap",
    queryTerms: [
      {
        value: companyName,
        status: "company",
        kind: "canonical_name",
        sourceUrl: "",
        evidenceQuote: ""
      },
      ...businessAnchors,
      {
        value: "官网 公司介绍 主营业务",
        status: "generic",
        kind: "identity_discovery",
        sourceUrl: "",
        evidenceQuote: ""
      }
    ],
    query: [
      companyName,
      ...businessAnchors.map((anchor) => anchor.value),
      "官网 公司介绍 主营业务"
    ].filter(Boolean).join(" ")
  };
}

function selectNewResearchPages(pages = [], companyName, seenUrls) {
  return (pages || [])
    .filter((page) => String(page.rawText || "").trim().length >= 20)
    .map((page) => ({ ...page, qualityScore: scoreSourcePage(page, companyName) }))
    .filter((page) => {
      const key = page.url || `${page.title || ""}:${String(page.rawText || "").slice(0, 120)}`;
      if (!key || seenUrls.has(key)) return false;
      seenUrls.add(key);
      return true;
    })
    .sort((left, right) => right.qualityScore - left.qualityScore)
    .slice(0, 8);
}

function withCurrentRunUrls(context = {}, seenUrls = new Set()) {
  return {
    ...context,
    currentRunUrls: uniqueStrings([
      ...(Array.isArray(context.currentRunUrls) ? context.currentRunUrls : []),
      ...seenUrls
    ])
  };
}

function scoreSourcePage(page, companyName) {
  const url = String(page?.url || "");
  const host = getHostname(url);
  const text = `${page?.title || ""}\n${page?.rawText || ""}\n${url}`;
  let score = 0;
  if (String(page?.rawText || "").length >= 800) score += 2;
  if (text.replace(/\s+/g, "").includes(companyName.replace(/\s+/g, ""))) score += 3;
  if (/官网|官方网站|about|company|investor|ir|news|press/i.test(url)) score += 1;
  if (/(gov|edu)\.cn$|hkexnews\.hk|sse\.com\.cn|szse\.cn|sec\.gov|cninfo\.com\.cn/i.test(host)) score += 4;
  if (/qimingvc|sequoiacap|idgcapital|matrixpartners|zhenfund|ggv|sourcecodecap|bailliegifford/i.test(host)) score += 3;
  if (/36kr|iyiou|lieyunwang|pedaily|chinamoneynetwork|techcrunch|theinformation|reuters|bloomberg|caixin|yicai/i.test(host)) score += 2;
  if (/baike|wikipedia|qcc|tianyancha|crunchbase/i.test(host)) score += 1;
  if (/search|so\.com|sogou|baidu\.com\/s\?|bing\.com|duckduckgo/i.test(url)) score -= 4;
  return score;
}

function getHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function emptyResearchResult() {
  return { plan: { gaps: [], queries: [] }, urls: [], pages: [], text: "" };
}

module.exports = {
  buildEvidenceVerificationQuery,
  createResearchAgentService
};
