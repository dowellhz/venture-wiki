const { buildUsCompanyEnrichmentQueries, US_COMPANY_SEARCH_STRATEGY_VERSION } = require("./search-query-builder.js");
const { classifyUsCompanySource, hostname, sourceStrengthRank } = require("./source-classifier.js");
const { extractCompanyNameFromFundingTitle, normalizeText } = require("./candidate-utils.js");
const { buildChineseCandidateSummary } = require("./chinese-summary-service.js");
const { evaluateUsCompanyCandidate } = require("./decision-service.js");
const { hasCompanyDefinition, isNewsHeadlineLike } = require("./ai/radar-normalizer.js");
const { createLogger } = require("../shared/logger.js");
const { createCandidatePatchService } = require("./enrichment/candidate-patch-service.js");
const {
  createUsCompanyFieldEvidenceArbitrationService
} = require("./field-evidence-arbitration-service.js");
const { createSourceRelevanceService } = require("./enrichment/source-relevance-service.js");
const { createFundingEventBuilder } = require("./enrichment/funding-event-builder.js");
const { createEnrichmentSearchAnalysisService } = require("./enrichment/enrichment-search-analysis-service.js");
const { createSourceSafetyService } = require("./enrichment/source-safety-service.js");
const { createSourcePageService } = require("./enrichment/source-page-service.js");
const { createEnrichmentEvidenceService, pageHasShareholderEvidence } = require("./enrichment/evidence-service.js");
const { fundingClaimsFromEvents } = require("./funding/funding-claim-model.js");
const {
  clearCandidateEvidenceDeferral,
  completeCandidateEnrichment,
  deferCandidateForEvidence
} = require("./candidate-enrichment-lifecycle.js");
const { evaluateManualEvidenceUrls } = require("./manual-evidence-url-service.js");
const {
  resolveTargetOperatingCompany
} = require("./target-operating-company-classification.js");
const { shouldHoldForSourceCorrection } = require("./source-correction-gate-service.js");
const {
  applySourceCorrectionFundingPolicy
} = require("./source-correction-funding-policy-service.js");
const {
  applySourceCorrectionExclusions,
  filterSourceCorrectionExcludedPages
} = require("./source-correction-exclusion-service.js");
const {
  stampSourceCorrectionEvidenceRevision
} = require("./source-correction-evidence-revision.js");
const {
  toRejectedSourceAttempt
} = require("../shared-company/company-source-identity-service.js");
const {
  buildSourceAcquisitionSnapshot,
  createUsCompanySourceAcquisitionService
} = require("./source-acquisition-service.js");

const logger = createLogger({ name: "us-company-enrichment", level: "warn" });
const { applyAiCandidatePatch, cleanResolvedVerificationIssues } = createCandidatePatchService({
  normalizeText,
  fieldEvidenceArbitrationService: createUsCompanyFieldEvidenceArbitrationService()
});
const {
  evaluateCandidatePageIdentity,
  isCandidateRelevantPage,
  normalizeUrlForCompare
} = createSourceRelevanceService({
  classifyUsCompanySource,
  extractCompanyNameFromFundingTitle,
  hostname,
  normalizeText
});
const {
  buildSourceExcerpts,
  buildSourceMaterials,
  classifySearchPages,
  inferWebsite,
  mergeCandidateSourcePage,
  mergeSourcePages,
  mergeSourceExcerpts,
  mergeSourceMaterials,
  summarizeClassifications
} = createSourcePageService({ classifyUsCompanySource, hostname, normalizeText, normalizeUrlForCompare });
const {
  cleanBlockedSourceVerificationIssues,
  filterAiPatchBlockedSources,
  filterPagesForAiNormalization
} = createSourceSafetyService({ hostname, normalizeText, normalizeUrlForCompare });
const { buildFundingEvents, filterFundingEventsBySourceSupport, mergeFundingEvents } = createFundingEventBuilder({
  normalizeText,
  sourceStrengthRank
});
const { buildEvidence, buildFieldConfidence, mergeEvidencePatch } = createEnrichmentEvidenceService({
  classifyUsCompanySource,
  hasCompanyDefinition,
  inferWebsite,
  isNewsHeadlineLike,
  normalizeText,
  normalizeUrlForCompare,
  sourceStrengthRank
});
function createUsCompanyEnrichmentService({
  searchPort = null,
  aiNormalizer = null,
  sourceCorrectionPlanner = null,
  sourceProcessingService = null,
  now = () => new Date().toISOString(),
  config = {},
  logger: serviceLogger = logger
} = {}) {
  const log = (message) => serviceLogger.info(message);
  const sourceAcquisitionService = createUsCompanySourceAcquisitionService({
    sourceProcessingService,
    now,
    logger: serviceLogger
  });
  const { runEnrichmentSearchAnalysis } = createEnrichmentSearchAnalysisService({
    buildUsCompanyEnrichmentQueries,
    classifySearchPages,
    filterPagesForAiNormalization,
    filterAiPatchBlockedSources,
    applyAiCandidatePatch,
    mergeCandidateSourcePage,
    mergeSourcePages,
    filterSourceCorrectionExcludedPages,
    sourceCorrectionPlanner,
    log,
    normalizeText
  });

  async function enrichCandidate(candidate = {}, context = {}) {
    const startedAt = Date.now();
    const name = String(candidate.nameEn || candidate.companyName || "").trim();
    if (!name) return { ...candidate, status: "failed", enrichmentError: "missing company name", updatedAt: now() };
    log(`start id=${candidate.id || ""} name=${name}`);

    const searchContext = {
      ...context,
      includeDomainHypotheses: context.includeDomainHypotheses ?? (candidate.website ? true : "always"),
      onSearchCandidatesDiscovered: sourceAcquisitionService.createDiscoveryHook(
        candidate,
        context.onSearchCandidatesDiscovered
      ),
      onEnrichmentAnalysisCheckpoint: async (analysis) => {
        await context.onEnrichmentAnalysisCheckpoint?.(analysis);
        await context.onEnrichmentCheckpoint?.(
          buildEnrichmentCheckpoint(candidate, analysis, now())
        );
      }
    };
    const analysis = await runEnrichmentSearchAnalysis({
      candidate,
      name,
      searchPort,
      aiNormalizer,
      context: searchContext,
      now
    });
    const enriched = buildEnrichedCandidate(candidate, analysis, { context, config, now });
    await sourceAcquisitionService.recordFinal(enriched);

    log(`decision id=${candidate.id || ""} name=${name} status=${enriched.status || ""} action=${enriched.automationDecision?.action || ""} missing=${(enriched.automationDecision?.missing || []).join("|")} elapsedMs=${Date.now() - startedAt}`);
    return enriched;
  }

  return { enrichCandidate };
}

function buildEnrichedCandidate(candidate = {}, analysis = {}, { context = {}, config = {}, now } = {}) {
  const {
    queries = [],
    searchResult = {},
    pages = [],
    sourceSafetyClassifications = [],
    aiPatch: rawAiPatch = null,
    normalizedCandidate: rawNormalizedCandidate = {},
    sourceCorrectionPlan = null,
    sourceCorrectionPlans = []
  } = analysis;
  const effectiveSourceCorrection = sourceCorrectionPlan || candidate.sourceCorrection || null;
  const fundingPolicy = applySourceCorrectionFundingPolicy({
    candidate: rawNormalizedCandidate,
    aiPatch: rawAiPatch,
    sourceCorrection: effectiveSourceCorrection
  });
  const aiPatch = fundingPolicy.aiPatch;
  const normalizedCandidate = fundingPolicy.candidate;
  const eligiblePages = filterSourceCorrectionExcludedPages(pages, effectiveSourceCorrection);
  const relevantPages = eligiblePages.filter((page) => isCandidateRelevantPage(normalizedCandidate, page, aiPatch, candidate));
  const sourceClassifications = sourceSafetyClassifications.map((item) => ({
    ...item,
    relevant: relevantPages.some((page) => (page.url || "") === item.url && (page.title || "") === item.title),
    entityRelevance: evaluateCandidatePageIdentity(
      normalizedCandidate,
      pages.find((page) => (page.url || "") === item.url && (page.title || "") === item.title) || item,
      aiPatch
    )
  }));
  const rejectedSourceAttempts = mergeRejectedSourceAttempts(
    candidate.rejectedSourceAttempts,
    sourceClassifications
      .filter((item) => item.entityRelevance?.decision === "rejected")
      .map((item) => toRejectedSourceAttempt(item.entityRelevance))
  );
  const extractedAt = now();
  const sourceCrawlSummary = summarizeClassifications(sourceClassifications);
  const sourceAcquisition = buildSourceAcquisitionSnapshot(
    candidate,
    pages,
    sourceClassifications,
    extractedAt
  );
  const evidence = buildEvidence(normalizedCandidate, relevantPages, extractedAt, aiPatch);
  const patch = mergeEvidencePatch(normalizedCandidate, evidence, sourceCrawlSummary);
  const candidateWithPatch = { ...normalizedCandidate, ...patch };
  const fundingEvents = buildFundingEvents(candidateWithPatch, evidence, aiPatch, { pages: relevantPages });
  const retainedFundingEvents = filterFundingEventsBySourceSupport(normalizedCandidate.fundingEvents, relevantPages);
  const aiFundingAuthority = aiPatch && typeof aiPatch === "object" && !aiPatch.aiNormalizationError;
  const aiRejectedCandidate = aiPatch
    && typeof aiPatch === "object"
    && !aiPatch.aiNormalizationError
    && !resolveTargetOperatingCompany(aiPatch);
  const enrichedBase = {
    ...candidateWithPatch,
    ...buildChineseCandidateSummary(candidateWithPatch),
    status: patch.confidence >= 0.7 ? "enriched" : "low_confidence",
    enrichmentStatus: "succeeded",
    enrichmentError: aiRejectedCandidate ? candidateWithPatch.enrichmentError : "",
    failureCategory: aiRejectedCandidate ? candidateWithPatch.failureCategory : "",
    aiNormalization: aiPatch || null,
    enrichmentQueries: queries,
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    enrichmentProviders: searchResult.providers || [],
    sourceClassifications,
    rejectedSourceAttempts,
    sourceCrawlSummary,
    sourceAcquisition,
    sourceCorrection: effectiveSourceCorrection,
    sourceCorrectionHistory: mergeSourceCorrectionHistory(
      candidate.sourceCorrectionHistory,
      sourceCorrectionPlans.length ? sourceCorrectionPlans : sourceCorrectionPlan
    ),
    sourceEvidence: evidence,
    sourceExcerpts: mergeSourceExcerpts(candidate.sourceExcerpts, buildSourceExcerpts(relevantPages, evidence, extractedAt)),
    sourceMaterials: mergeSourceMaterials(candidate.sourceMaterials, buildSourceMaterials(relevantPages, extractedAt)),
    manualEvidenceUrls: evaluateManualEvidenceUrls(candidate.manualEvidenceUrls, sourceClassifications),
    fundingEvents: aiFundingAuthority && !fundingEvents.length
      ? fundingEvents
      : mergeFundingEvents(retainedFundingEvents, fundingEvents),
    fieldConfidence: buildFieldConfidence(candidateWithPatch, evidence),
    sourceUrls: buildCurrentSourceUrls(relevantPages),
    updatedAt: extractedAt
  };
  const sourceSafeCandidate = applySourceCorrectionExclusions(enrichedBase).company;
  const correctionAwareCandidate = {
    ...sourceSafeCandidate,
    sourceCorrection: stampSourceCorrectionEvidenceRevision(effectiveSourceCorrection, sourceSafeCandidate)
  };
  const decision = evaluateUsCompanyCandidate(correctionAwareCandidate, context.config || config);
  const completed = completeCandidateEnrichment({
    ...correctionAwareCandidate,
    status: decision.status,
    automationDecision: decision.decision,
    decisions: [decision.decision, ...(candidate.decisions || [])].slice(0, 20),
    sourceGateRetryCount: nextSourceGateRetryCount(candidate, decision.decision, sourceAcquisition)
  }, { now: extractedAt });
  const shouldWaitForEvidence = isSourceGateDecision(decision.decision)
    && (!sourceAcquisition.evidenceAttemptCompleted
      || sourceCorrectionPlan?.terminalAction === "wait_fetch"
      || sourceCorrectionPlan?.terminalAction === "historical_verified");
  const correctionRequiresEvidence = shouldHoldForSourceCorrection(
    correctionAwareCandidate,
    decision.decision
  );
  const enriched = shouldWaitForEvidence || correctionRequiresEvidence
    ? deferCandidateForEvidence(completed, {
      now: extractedAt,
      reason: sourceCorrectionPlan?.reason || "",
      immediate: false,
      maxAttempts: context.config?.maxEnrichmentAttempts || config.maxEnrichmentAttempts
    })
    : clearCandidateEvidenceDeferral(completed);
  enriched.verificationIssues = cleanResolvedVerificationIssues(cleanBlockedSourceVerificationIssues(enriched, sourceClassifications));
  enriched.fundingClaims = fundingClaimsFromEvents(enriched);
  return enriched;
}

function buildEnrichmentCheckpoint(candidate = {}, analysis = {}, checkpointAt = "") {
  const plans = Array.isArray(analysis.sourceCorrectionPlans)
    ? analysis.sourceCorrectionPlans
    : (analysis.sourceCorrectionPlan ? [analysis.sourceCorrectionPlan] : []);
  return {
    stage: analysis.stage || "",
    checkpointAt,
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    enrichmentQueries: Array.isArray(analysis.queries) ? analysis.queries : [],
    enrichmentProviders: analysis.searchResult?.providers || [],
    sourceAcquisition: buildSourceAcquisitionSnapshot(
      candidate,
      analysis.pages || [],
      analysis.sourceSafetyClassifications || [],
      checkpointAt
    ),
    sourceCorrection: analysis.sourceCorrectionPlan || candidate.sourceCorrection || null,
    sourceCorrectionHistory: mergeSourceCorrectionHistory(
      candidate.sourceCorrectionHistory,
      plans
    )
  };
}

function mergeSourceCorrectionHistory(previous = [], plans = null) {
  const next = Array.isArray(plans) ? plans : (plans ? [plans] : []);
  if (!next.length) return Array.isArray(previous) ? previous : [];
  return [...(Array.isArray(previous) ? previous : []), ...next].slice(-8);
}

function mergeRejectedSourceAttempts(previous = [], next = []) {
  const byKey = new Map();
  for (const item of [
    ...(Array.isArray(previous) ? previous : []),
    ...(Array.isArray(next) ? next : [])
  ]) {
    const key = `${item?.sourceUrl || ""}|${item?.reasonCode || ""}`.toLowerCase();
    if (!key.replace("|", "")) continue;
    byKey.set(key, item);
  }
  return Array.from(byKey.values()).slice(0, 30);
}

function buildCurrentSourceUrls(relevantPages = []) {
  return Array.from(new Set((Array.isArray(relevantPages) ? relevantPages : [])
    .map((page) => page?.url)
    .filter(Boolean)));
}

function nextSourceGateRetryCount(candidate = {}, decision = {}, sourceAcquisition = {}) {
  if (decision?.passed || !isSourceGateDecision(decision)) return 0;
  if (!sourceAcquisition.evidenceAttemptCompleted) return Number(candidate.sourceGateRetryCount || 0);
  return Math.min(2, Number(candidate.sourceGateRetryCount || 0) + 1);
}

function isSourceGateDecision(decision = {}) {
  return decision
    && decision.action === "hold"
    && Array.isArray(decision.missing)
    && decision.missing.some((item) => /独立来源/.test(String(item || "")));
}

module.exports = {
  createUsCompanyEnrichmentService,
  buildEvidence,
  buildFieldConfidence,
  buildFundingEvents,
  buildSourceExcerpts,
  pageHasShareholderEvidence,
  classifySearchPages,
  filterPagesForAiNormalization,
  mergeEvidencePatch
};
