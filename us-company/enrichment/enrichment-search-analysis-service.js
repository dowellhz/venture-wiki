"use strict";

const { modelServiceFailure } = require("../../shared/radar-service-recovery.js");

const { isUsableEvidencePage } = require("../manual-evidence-url-service.js");
const {
  createCanonicalSearchSupplementService
} = require("./canonical-search-supplement-service.js");
const {
  shouldRunSourceCorrection
} = require("../source-correction-planner-service.js");
const {
  createEnrichmentStageContext
} = require("../enrichment-time-budget.js");

function createEnrichmentSearchAnalysisService({
  buildUsCompanyEnrichmentQueries,
  classifySearchPages,
  filterPagesForAiNormalization,
  filterAiPatchBlockedSources,
  applyAiCandidatePatch,
  mergeCandidateSourcePage,
  mergeSourcePages,
  filterSourceCorrectionExcludedPages = (pages) => Array.isArray(pages) ? pages : [],
  sourceCorrectionPlanner,
  log,
  normalizeText
}) {
  const {
    runCanonicalNameSupplement
  } = createCanonicalSearchSupplementService({
    buildUsCompanyEnrichmentQueries,
    classifySearchPages,
    filterPagesForAiNormalization,
    filterAiPatchBlockedSources,
    applyAiCandidatePatch,
    mergeCandidateSourcePage,
    filterSourceCorrectionExcludedPages,
    normalizeCandidateWithAi,
    log,
    normalizeText
  });

  async function runEnrichmentSearchAnalysis({
    candidate = {},
    name = "",
    searchPort = null,
    aiNormalizer = null,
    context = {},
    now = () => new Date().toISOString()
  }) {
    const budget = context.enrichmentBudget || {};
    const stageContext = (stage) => createEnrichmentStageContext(context, budget, stage);
    const refresh = candidate.evidenceRefresh;
    if (refresh?.startedAt && refresh.startedAt === candidate.enrichmentStartedAt) {
      return refreshEvidence(candidate, refresh.sourceUrl, name, searchPort, aiNormalizer, context, stageContext, now);
    }
    let queries = buildUsCompanyEnrichmentQueries(candidate);
    const roundSupplementCount = queries.filter((query) => String(query.key || "").startsWith("round_supplement_")).length;
    log?.(`search-start id=${candidate.id || ""} name=${name} queries=${queries.length} roundSupplement=${roundSupplementCount}`);
    let searchResult = searchPort?.search
      ? await searchPort.search(name, queries, {
        ...stageContext("primarySearch"),
        queryLimit: Math.min(queries.length, 12),
        maxCandidatePages: 12,
        maxHydratedPages: 12,
        targetUsablePages: 8,
        searchResultLimit: 6,
        requireQueryCoverage: true
      })
      : { pages: [], urls: [], text: "", providers: [] };
    log?.(`search-finish id=${candidate.id || ""} name=${name} pages=${Array.isArray(searchResult.pages) ? searchResult.pages.length : 0} providers=${(searchResult.providers || []).join(",")}`);
    let pages = mergeCandidateSourcePage(candidate, Array.isArray(searchResult.pages) ? searchResult.pages : []);
    let sourceSafetyClassifications = classifySearchPages(pages, now());
    const aiPages = filterPagesForAiNormalization(
      filterSourceCorrectionExcludedPages(pages, candidate.sourceCorrection),
      sourceSafetyClassifications
    );
    log?.(`ai-start id=${candidate.id || ""} name=${name} pages=${aiPages.length} filtered=${pages.length - aiPages.length}`);
    const rawAiPatch = await normalizeCandidateWithAi(
      aiNormalizer,
      candidate,
      aiPages,
      stageContext("primaryNormalization")
    );
    let aiPatch = filterAiPatchBlockedSources(rawAiPatch, sourceSafetyClassifications);
    log?.(`ai-finish id=${candidate.id || ""} name=${name} aiError=${aiPatch?.aiNormalizationError || ""}`);
    let normalizedCandidate = applyAiCandidatePatch(candidate, aiPatch);
    ({ queries, searchResult, pages, sourceSafetyClassifications, aiPatch, normalizedCandidate } = await runCanonicalNameSupplement({
      candidate,
      normalizedCandidate,
      originalName: name,
      queries,
      searchResult,
      pages,
      sourceSafetyClassifications,
      aiPatch,
      searchPort,
      aiNormalizer,
      context: stageContext("canonicalSupplement")
    }));
    await notifyEnrichmentCheckpoint(context, "primary_analysis", {
      queries,
      searchResult,
      pages,
      sourceSafetyClassifications,
      aiPatch
    });
    let sourceCorrectionPlan = null;
    const sourceCorrectionPlans = [];
    if (sourceCorrectionPlanner && shouldRunSourceCorrection(candidate, { pages })) {
      sourceCorrectionPlan = await sourceCorrectionPlanner(candidate, {
        queries,
        pages,
        sourceSafetyClassifications,
        aiPatch
      }, stageContext("correctionPlanning"));
      if (sourceCorrectionPlan) sourceCorrectionPlans.push(sourceCorrectionPlan);
      await notifyEnrichmentCheckpoint(context, "correction_planned", {
        queries,
        searchResult,
        pages,
        sourceSafetyClassifications,
        aiPatch,
        sourceCorrectionPlan,
        sourceCorrectionPlans
      });
      if (sourceCorrectionPlan?.terminalAction === "retry"
        && sourceCorrectionPlan.nextQueries?.length
        && searchPort?.search) {
        const correctionQueries = sourceCorrectionPlan.nextQueries.map((item, index) => ({
          key: `agentic_correction_${index + 1}`,
          section: "funding",
          query: item.query,
          purpose: item.purpose
        }));
        const correctionResult = await searchPort.search(name, correctionQueries, {
          ...stageContext("correctionSearch"),
          queryLimit: correctionQueries.length,
          maxCandidatePages: 8,
          maxHydratedPages: 8,
          targetUsablePages: 4,
          searchResultLimit: 6
        });
        queries = [...queries, ...correctionQueries];
        searchResult = mergeSearchResults(searchResult, correctionResult);
        pages = mergeSourcePages(pages, correctionResult.pages || []);
        sourceSafetyClassifications = classifySearchPages(pages, now());
        await notifyEnrichmentCheckpoint(context, "correction_sources_acquired", {
          queries,
          searchResult,
          pages,
          sourceSafetyClassifications,
          aiPatch,
          sourceCorrectionPlan,
          sourceCorrectionPlans
        });
        const correctedRawPatch = await normalizeCandidateWithAi(
          aiNormalizer,
          normalizedCandidate,
          filterPagesForAiNormalization(
            filterSourceCorrectionExcludedPages(pages, sourceCorrectionPlan),
            sourceSafetyClassifications
          ),
          stageContext("correctedNormalization")
        );
        aiPatch = filterAiPatchBlockedSources(correctedRawPatch, sourceSafetyClassifications);
        normalizedCandidate = applyAiCandidatePatch(normalizedCandidate, aiPatch);
        await notifyEnrichmentCheckpoint(context, "correction_analysis", {
          queries,
          searchResult,
          pages,
          sourceSafetyClassifications,
          aiPatch,
          sourceCorrectionPlan,
          sourceCorrectionPlans
        });
        const finalCorrectionPlan = await sourceCorrectionPlanner({
          ...candidate,
          ...normalizedCandidate,
          sourceCorrectionHistory: [
            ...(Array.isArray(candidate.sourceCorrectionHistory) ? candidate.sourceCorrectionHistory : []),
            ...sourceCorrectionPlans
          ].slice(-8)
        }, {
          queries,
          pages,
          sourceSafetyClassifications,
          aiPatch
        }, stageContext("finalCorrectionDecision"));
        if (finalCorrectionPlan) {
          sourceCorrectionPlan = finalCorrectionPlan;
          sourceCorrectionPlans.push(finalCorrectionPlan);
        }
        await notifyEnrichmentCheckpoint(context, "correction_finalized", {
          queries,
          searchResult,
          pages,
          sourceSafetyClassifications,
          aiPatch,
          sourceCorrectionPlan,
          sourceCorrectionPlans
        });
      }
    }
    return {
      queries,
      searchResult,
      pages,
      sourceSafetyClassifications,
      aiPatch,
      normalizedCandidate,
      sourceCorrectionPlan,
      sourceCorrectionPlans
    };
  }

  async function refreshEvidence(candidate, sourceUrl, name, searchPort, aiNormalizer, context, stageContext, now) {
    const fetched = await searchPort?.fetchPublicPage?.(sourceUrl, {
      ...stageContext("primarySearch"), companyName: name, source: "us-company-radar-evidence-refresh"
    });
    const text = normalizeText(fetched?.text || fetched?.rawMarkdown || "");
    if (!isUsableEvidencePage(fetched, text)) throw new Error(fetched?.error || "新来源未返回可用正文");
    const retainedPages = (Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : [])
      .filter(item => item?.sourceUrl && item.text)
      .slice(0, 6)
      .map(item => ({
        url: item.sourceUrl, title: item.sourceTitle, rawText: item.text, publishedAt: item.publishedAt
      }));
    const page = { url: fetched?.url || sourceUrl, title: fetched?.title || sourceUrl,
      rawText: text, publishedAt: fetched?.publishedAt };
    const pages = mergeSourcePages([page], retainedPages);
    const sourceSafetyClassifications = classifySearchPages(pages, now());
    const aiPages = filterPagesForAiNormalization(
      filterSourceCorrectionExcludedPages(pages, candidate.sourceCorrection), sourceSafetyClassifications
    );
    if (!aiPages.some(item => item.url === page.url)) throw new Error("新来源未通过正文筛选");
    const raw = await normalizeCandidateWithAi(aiNormalizer, candidate, aiPages, stageContext("primaryNormalization"));
    if (!raw || raw.aiNormalizationError) throw new Error(raw?.aiNormalizationError || "定向复审未返回有效判断");
    const aiPatch = filterAiPatchBlockedSources(raw, sourceSafetyClassifications);
    const analysis = {
      queries: [], searchResult: { providers: [] }, pages, sourceSafetyClassifications,
      aiPatch, normalizedCandidate: applyAiCandidatePatch(candidate, aiPatch)
    };
    await notifyEnrichmentCheckpoint(context, "primary_analysis", analysis);
    return analysis;
  }

  return { runEnrichmentSearchAnalysis };
}

async function notifyEnrichmentCheckpoint(context = {}, stage = "", analysis = {}) {
  if (typeof context.onEnrichmentAnalysisCheckpoint !== "function") return;
  await context.onEnrichmentAnalysisCheckpoint({ ...analysis, stage });
}

function mergeSearchResults(previous = {}, next = {}) {
  return {
    ...previous,
    ...next,
    providers: Array.from(new Set([...(previous.providers || []), ...(next.providers || [])])),
    resultProviders: Array.from(new Set([...(previous.resultProviders || []), ...(next.resultProviders || [])]))
  };
}

async function normalizeCandidateWithAi(aiNormalizer, candidate = {}, pages = [], context = {}) {
  if (!aiNormalizer) return null;
  try {
    return await aiNormalizer(candidate, pages, { ...context, deferServiceFailures: true });
  } catch (error) {
    if (context.signal?.aborted || modelServiceFailure(error)) throw error;
    return { aiNormalizationError: error?.message || String(error) };
  }
}

module.exports = {
  createEnrichmentSearchAnalysisService,
  normalizeCandidateWithAi
};
