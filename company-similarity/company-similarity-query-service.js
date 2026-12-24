"use strict";

const { Result } = require("../shared/result.js");
const {
  assessCompanySimilarityData,
  buildCompanySimilarityFeatures,
  rankSimilarCompanies,
  scoreCompanySimilarity
} = require("./company-similarity-score-service.js");

const MIN_RECOMMENDED_MATCH_PERCENT = 60;

function createCompanySimilarityQueryService({
  cache,
  idField = "entryId",
  method,
  refType = "",
  defaultLimit = 5,
  defaultThreshold = 0.28,
  repositoryAvailable = () => true,
  repositoryUnavailableMessage = "company similarity repository is unavailable",
  companyNotFoundMessage = "Company not found",
  rankingLimit = ({ limit }) => limit,
  emptyResult = {},
  feedbackService = null,
  enrichRankedItems = async ({ ranked }) => ({ items: ranked })
} = {}) {
  async function findSimilarCompanies(rawId, options = {}) {
    const id = String(rawId || "").trim();
    if (!id) return Result.fail(`${idField} is required`);
    if (!repositoryAvailable()) return Result.fail(repositoryUnavailableMessage);

    const limit = options.limit || defaultLimit;
    const threshold = options.threshold || defaultThreshold;
    const feedback = feedbackService?.listFeedback
      ? await feedbackService.listFeedback(refType || "wiki_entry", id)
      : [];
    const feedbackRevision = feedback
      .map((item) => `${item.candidateId}:${item.decision}:${item.updatedAt || ""}`)
      .sort()
      .join("|");
    const cached = await cache.run(`${id}:${limit}:${threshold}:${feedbackRevision}`, async (companies) => {
      const target = companies.find((company) => company.id === id);
      if (!target) return Result.fail(companyNotFoundMessage);

      const dataQuality = assessCompanySimilarityData(buildCompanySimilarityFeatures(target));
      if (!dataQuality.ready) {
        return Result.ok(buildResponse({
          id,
          method,
          refType,
          recommendationStatus: "insufficient_data",
          feedbackRevision,
          missingFields: dataQuality.missingFields,
          ...emptyResult,
          items: []
        }));
      }

      const algorithmRanked = rankSimilarCompanies(target, companies, {
        limit: rankingLimit({ limit, threshold }),
        threshold
      });
      const ranked = applySimilarityFeedback({
        target,
        companies,
        ranked: algorithmRanked,
        feedback
      }).filter(hasRecommendedMatchPercent);
      const enriched = await enrichRankedItems({
        id,
        target,
        companies,
        ranked,
        limit,
        threshold
      });
      const items = Array.isArray(enriched?.items) ? enriched.items : [];
      return Result.ok(buildResponse({
        id,
        method,
        refType,
        recommendationStatus: items.length ? "ready" : "no_matches",
        feedbackRevision,
        missingFields: [],
        ...enriched,
        items
      }));
    });
    return { ...cached.value, cache: cached.cache };
  }

  async function recordFeedback(payload = {}) {
    if (!feedbackService?.recordFeedback) return Result.fail("similarity feedback service unavailable");
    return feedbackService.recordFeedback(payload);
  }

  return { findSimilarCompanies, recordFeedback, cacheStats: cache.stats };
}

function applySimilarityFeedback({ target = {}, companies = [], ranked = [], feedback = [] } = {}) {
  const feedbackByCandidate = new Map((Array.isArray(feedback) ? feedback : [])
    .filter((item) => item?.candidateId)
    .map((item) => [String(item.candidateId), item]));
  const byId = new Map();
  for (const item of Array.isArray(ranked) ? ranked : []) {
    const companyId = String(item?.company?.id || "");
    const decision = feedbackByCandidate.get(companyId);
    if (decision?.decision === "not_same_lane") continue;
    byId.set(companyId, attachFeedback(item, decision));
  }
  for (const decision of feedbackByCandidate.values()) {
    if (decision.decision !== "same_lane" || byId.has(decision.candidateId)) continue;
    const company = companies.find((candidate) => String(candidate?.id || "") === String(decision.candidateId));
    if (!company) continue;
    byId.set(String(company.id), attachFeedback(scoreCompanySimilarity(target, company), decision));
  }
  return Array.from(byId.values()).sort((left, right) => (
    feedbackPriority(right.feedback) - feedbackPriority(left.feedback)
    || Number(right.competition?.strength || 0) - Number(left.competition?.strength || 0)
    || Number(right.matchPercent || 0) - Number(left.matchPercent || 0)
    || Number(right.score || 0) - Number(left.score || 0)
    || String(left.company?.title || "").localeCompare(String(right.company?.title || ""), "zh-Hans-CN")
  ));
}

function attachFeedback(item = {}, feedback = null) {
  if (!feedback) return item;
  if (feedback.decision !== "same_lane") return { ...item, feedback };
  return {
    ...item,
    eligible: true,
    matchPercent: Math.max(85, Number(item.matchPercent || 0)),
    scorePercent: Math.max(85, Number(item.matchPercent || 0)),
    matchLevel: "high",
    feedback,
    reasons: [{
      dimension: "human_feedback",
      label: feedback.reason || "人工确认属于同一赛道",
      matches: []
    }, ...(item.reasons || [])]
  };
}

function feedbackPriority(feedback = null) {
  if (feedback?.decision === "same_lane") return 2;
  if (feedback?.decision === "uncertain") return 1;
  return 0;
}

function hasRecommendedMatchPercent(item) {
  return Number(item?.matchPercent || 0) >= MIN_RECOMMENDED_MATCH_PERCENT;
}

function buildResponse({
  id,
  method,
  refType,
  recommendationStatus,
  missingFields,
  ...payload
}) {
  return {
    entryId: id,
    ...(refType ? { refType } : {}),
    method,
    dynamic: true,
    recommendationStatus,
    missingFields,
    ...payload
  };
}

module.exports = {
  MIN_RECOMMENDED_MATCH_PERCENT,
  applySimilarityFeedback,
  createCompanySimilarityQueryService,
  hasRecommendedMatchPercent
};
