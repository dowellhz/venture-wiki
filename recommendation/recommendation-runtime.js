"use strict";

const {
  createCompanySimilarityService
} = require("../company-similarity/company-similarity-service.js");
const {
  createUsCompanySimilarityService
} = require("../company-similarity/us-company-similarity-service.js");
const {
  createCompanySimilarityFeedbackService
} = require("../company-similarity/company-similarity-feedback-service.js");
const {
  createPostgresContentRecommendationRepository
} = require("../storage/postgres/recommendation/postgres-content-recommendation-repository.js");
const {
  createContentRecommendationService
} = require("./content-recommendation-service.js");
const {
  createCompanySimilarityRecommendationProcessor,
  createMaterializedCompanySimilarityService
} = require("./company-similarity-recommendation-service.js");
const {
  createRelatedContentRecommendationProcessor
} = require("./related-content-recommendation-processor.js");

const RECOMMENDATION_TYPES = Object.freeze({
  COMPANY_SIMILARITY: "company_similarity",
  US_COMPANY_SIMILARITY: "us_company_similarity",
  COMPANY_RELATED_RESEARCH: "company_related_research",
  REPORT_FURTHER_READING: "report_further_reading",
  FUNDING_BRIEF_RELATED: "funding_brief_related"
});

function createRecommendationRuntime({
  postgresWikiStore,
  recommendationRepository = null,
  appendAuditEvent = async () => {},
  now = () => new Date(),
  config = {}
} = {}) {
  const repository = recommendationRepository
    || createPostgresContentRecommendationRepository({ postgresWikiStore });
  const dynamicCompanySimilarity = createCompanySimilarityService({ postgresWikiStore });
  const dynamicUsCompanySimilarity = createUsCompanySimilarityService({ postgresWikiStore });
  const processors = {
    [RECOMMENDATION_TYPES.COMPANY_SIMILARITY]: createCompanySimilarityRecommendationProcessor({
      dynamicService: dynamicCompanySimilarity,
      postgresWikiStore,
      recommendationType: RECOMMENDATION_TYPES.COMPANY_SIMILARITY,
      subjectRefType: "wiki_entry",
      algorithmVersion: "explainable_company_similarity_v8",
      readSubjectRevision: async (entryId) => {
        const entry = await postgresWikiStore?.readEntryById?.(entryId);
        return String(entry?.contentHash || entry?.updatedAt || "");
      },
      readCorpusVersion: postgresWikiStore?.readCompanySimilarityCorpusVersion
        ? () => postgresWikiStore.readCompanySimilarityCorpusVersion()
        : null
    }),
    [RECOMMENDATION_TYPES.US_COMPANY_SIMILARITY]: createCompanySimilarityRecommendationProcessor({
      dynamicService: dynamicUsCompanySimilarity,
      postgresWikiStore,
      recommendationType: RECOMMENDATION_TYPES.US_COMPANY_SIMILARITY,
      subjectRefType: "us_company",
      algorithmVersion: "explainable_us_company_similarity_v1",
      readSubjectRevision: async (companyId) => {
        const company = postgresWikiStore?.readUsCompanyById
          ? await postgresWikiStore.readUsCompanyById(companyId)
          : (await postgresWikiStore?.readUsCompanyRecords?.() || [])
              .find((item) => item.id === companyId);
        return String(company?.contentHash || company?.updatedAt || "");
      },
      readCorpusVersion: postgresWikiStore?.readUsCompanySimilarityCorpusVersion
        ? () => postgresWikiStore.readUsCompanySimilarityCorpusVersion()
        : null
    }),
    [RECOMMENDATION_TYPES.COMPANY_RELATED_RESEARCH]: createRelatedContentRecommendationProcessor({
      repository,
      postgresWikiStore,
      algorithmVersion: "company_related_research_v1",
      subjectKind: "company",
      candidateTypes: ["report", "brief"]
    }),
    [RECOMMENDATION_TYPES.REPORT_FURTHER_READING]: createRelatedContentRecommendationProcessor({
      repository,
      postgresWikiStore,
      algorithmVersion: "report_further_reading_v1",
      subjectKind: "report",
      candidateTypes: ["report", "brief"]
    }),
    [RECOMMENDATION_TYPES.FUNDING_BRIEF_RELATED]: createRelatedContentRecommendationProcessor({
      repository,
      postgresWikiStore,
      algorithmVersion: "funding_brief_related_v1",
      subjectKind: "brief",
      candidateTypes: ["brief"]
    })
  };
  const recommendationService = createContentRecommendationService({
    repository,
    processors,
    appendAuditEvent,
    now
  });
  recommendationService.isWorkerEnabled = () => config.workerEnabled === true;
  recommendationService.isReconciliationEnabled = () => config.reconciliationEnabled === true;
  const feedbackService = createCompanySimilarityFeedbackService({ repository: postgresWikiStore });
  return {
    repository,
    processors,
    recommendationService,
    companySimilarityService: createMaterializedCompanySimilarityService({
      recommendationService,
      feedbackService,
      recommendationType: RECOMMENDATION_TYPES.COMPANY_SIMILARITY,
      subjectRefType: "wiki_entry"
    }),
    usCompanySimilarityService: createMaterializedCompanySimilarityService({
      recommendationService,
      feedbackService,
      recommendationType: RECOMMENDATION_TYPES.US_COMPANY_SIMILARITY,
      subjectRefType: "us_company"
    })
  };
}

module.exports = {
  RECOMMENDATION_TYPES,
  createRecommendationRuntime
};
