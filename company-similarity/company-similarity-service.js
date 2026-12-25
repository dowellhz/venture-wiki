"use strict";

const {
  MIN_RECOMMENDED_MATCH_PERCENT,
  createCompanySimilarityQueryService
} = require("./company-similarity-query-service.js");
const {
  createVersionedSimilarityCache
} = require("./versioned-similarity-cache.js");
const { createCompanySimilarityFeedbackService } = require("./company-similarity-feedback-service.js");

function createCompanySimilarityService({
  postgresWikiStore,
  limit = 5,
  threshold = 0.28,
  similarityCache = null
} = {}) {
  const cache = similarityCache || createVersionedSimilarityCache({
    namespace: "wiki-company-similarity",
    readVersion: postgresWikiStore?.readCompanySimilarityCorpusVersion
      ? () => postgresWikiStore.readCompanySimilarityCorpusVersion()
      : null,
    readCorpus: () => postgresWikiStore.readCompanySimilarityEntries({ similarityOnly: true })
  });

  return createCompanySimilarityQueryService({
    cache,
    defaultLimit: limit,
    defaultThreshold: threshold,
    rankingLimit: ({ limit: effectiveLimit }) => Math.max(Number(effectiveLimit) * 4, 20),
    method: "explainable_company_similarity_v8",
    feedbackService: createCompanySimilarityFeedbackService({ repository: postgresWikiStore }),
    repositoryAvailable: () => Boolean(postgresWikiStore?.readCompanySimilarityEntries),
    companyNotFoundMessage: "Company entry not found"
  });
}

module.exports = { MIN_RECOMMENDED_MATCH_PERCENT, createCompanySimilarityService };
