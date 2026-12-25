"use strict";

const {
  createCompanySimilarityQueryService
} = require("./company-similarity-query-service.js");
const {
  buildUsCompanySimilarityEvidence
} = require("./us-company-similarity-evidence-service.js");
const {
  createVersionedSimilarityCache
} = require("./versioned-similarity-cache.js");
const { createCompanySimilarityFeedbackService } = require("./company-similarity-feedback-service.js");

function createUsCompanySimilarityService({
  postgresWikiStore,
  limit = 5,
  threshold = 0.28,
  similarityCache = null
} = {}) {
  const cache = similarityCache || createVersionedSimilarityCache({
    namespace: "us-company-similarity",
    readVersion: postgresWikiStore?.readUsCompanySimilarityCorpusVersion
      ? () => postgresWikiStore.readUsCompanySimilarityCorpusVersion()
      : null,
    readCorpus: async () => (await postgresWikiStore.readUsCompanyRecords({ similarityOnly: true })).map(toSimilarityCompany)
  });

  const queryService = createCompanySimilarityQueryService({
    cache,
    idField: "companyId",
    method: "explainable_us_company_similarity_v1",
    refType: "us_company",
    defaultLimit: limit,
    defaultThreshold: threshold,
    feedbackService: createCompanySimilarityFeedbackService({ repository: postgresWikiStore }),
    repositoryAvailable: () => Boolean(
      postgresWikiStore?.readUsCompanyRecords
      && postgresWikiStore?.readUsCompanySources
    ),
    repositoryUnavailableMessage: "US company similarity repository is unavailable",
    companyNotFoundMessage: "US company not found",
    rankingLimit: ({ limit: effectiveLimit }) => Math.max(Number(effectiveLimit) * 3, 10),
    emptyResult: { references: [] },
    enrichRankedItems: async ({ target, companies, ranked, limit: effectiveLimit }) => {
      const companyIds = [target.id, ...ranked.map((item) => item.company.id)];
      const sourceRows = postgresWikiStore.readUsCompanySourcesByCompanyIds
        ? await postgresWikiStore.readUsCompanySourcesByCompanyIds(companyIds)
        : (await Promise.all(companyIds.map((candidateId) => (
            postgresWikiStore.readUsCompanySources(candidateId)
          )))).flat();
      const sourcesByCompanyId = groupSourcesByCompanyId(sourceRows);
      const targetSources = sourcesByCompanyId.get(target.id) || [];
      const references = [];
      const items = ranked.map((item) => {
        const candidate = companies.find((company) => company.id === item.company.id) || {};
        const evidence = buildUsCompanySimilarityEvidence({
          target,
          candidate,
          targetSources,
          candidateSources: sourcesByCompanyId.get(item.company.id) || [],
          reasons: item.reasons
        });
        if (!evidence.verified && item.feedback?.decision !== "same_lane") return null;
        references.push(...evidence.references);
        return {
          ...item,
          company: { ...item.company, refType: "us_company" },
          evidence: {
            verified: evidence.verified,
            feedbackConfirmed: item.feedback?.decision === "same_lane",
            referenceIds: evidence.referenceIds
          }
        };
      }).filter(Boolean).slice(0, Math.max(1, Math.min(10, Number(effectiveLimit))));
      return {
        references: dedupeReferences(references),
        items
      };
    }
  });

  return queryService;
}

function groupSourcesByCompanyId(sources = []) {
  const groups = new Map();
  for (const source of Array.isArray(sources) ? sources : []) {
    const companyId = String(source?.companyId || "").trim();
    if (!companyId) continue;
    const values = groups.get(companyId) || [];
    values.push(source);
    groups.set(companyId, values);
  }
  return groups;
}

function toSimilarityCompany(company = {}) {
  return {
    ...company,
    directoryCategories: Array.isArray(company.directoryCategoryClassification?.categories)
      ? company.directoryCategoryClassification.categories
      : [],
    companyAliases: [
      ...(Array.isArray(company.companyAliases) ? company.companyAliases : []),
      company.nameEn,
      company.companyName
    ].filter(Boolean)
  };
}

function dedupeReferences(references = []) {
  const byId = new Map();
  for (const reference of references) {
    const key = `${reference.companyId}|${reference.url}`;
    if (!byId.has(key)) byId.set(key, reference);
  }
  return Array.from(byId.values());
}

module.exports = {
  createUsCompanySimilarityService,
  groupSourcesByCompanyId,
  toSimilarityCompany
};
