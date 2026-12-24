"use strict";

const PUBLIC_ROUTES = [
  ["basic.public", "basicApiRoutes", "handlePublic"],
  ["system-status.public", "systemStatusRoutes", "handle"],
  ["auth.public", "authRoutes", "handlePublic"],
  ["connector.public", "connectorRoutes", "handlePublic"]
];

const PRE_AUTH_ROUTES = [
  ["internal-research-search.pre-auth", "internalResearchSearchRoutes", "handle"],
  ["odr-search.pre-auth", "odrSearchRoutes", "handle"]
];

const PROTECTED_ROUTES = [
  ["auth.protected", "authRoutes", "handleProtected"],
  ["connector.protected", "connectorRoutes", "handleProtected"],
  ["state.protected", "stateRoutes", "handle"],
  ["wiki-directory.protected", "wikiDirectoryRoutes", "handle"],
  ["company-similarity.protected", "companySimilarityRoutes", "handle"],
  ["content-recommendation.protected", "contentRecommendationRoutes", "handle"],
  ["entry-read.protected", "entryReadRoutes", "handle"],
  ["basic.protected", "basicApiRoutes", "handleProtected"],
  ["token-usage.protected", "tokenUsageRoutes", "handle"],
  ["runtime-config.protected", "runtimeConfigRoutes", "handle"],
  ["financing-radar.protected", "financingRadarRoutes", "handle"],
  ["weekly-financing.protected", "weeklyFinancingRoutes", "handle"],
  ["us-company.protected", "usCompanyRoutes", "handle"],
  ["query.protected", "queryRoutes", "handle"],
  ["content-relation.protected", "contentRelationRoutes", "handle"],
  ["file.protected", "fileRoutes", "handle"],
  ["operation.protected", "operationRoutes", "handle"],
  ["maintenance-evidence.protected", "maintenanceEvidenceRoutes", "handle"],
  ["job.protected", "jobRoutes", "handle"],
  ["legal-document.protected", "legalDocumentRoutes", "handle"],
  ["batch-ingest.protected", "batchIngestRoutes", "handle"],
  ["industry-paper.protected", "industryPaperRoutes", "handle"],
  ["industry-prospectus.protected", "industryProspectusRoutes", "handle"],
  ["meeting-sum.protected", "meetingSumRoutes", "handle"],
  ["ingest.protected", "ingestRoutes", "handle"],
  ["entry-write.protected", "entryWriteRoutes", "handle"],
  ["person-duplicate-review.protected", "personDuplicateReviewRoutes", "handle"],
  ["review-inbox.protected", "reviewInboxRoutes", "handle"],
  ["wiki-lint.protected", "wikiLintRoutes", "handle"],
  ["research-graph.protected", "researchGraphRoutes", "handle"],
  ["person.protected", "personRoutes", "handle"],
  ["entry-version.protected", "entryVersionRoutes", "handle"]
];

function createDefaultApiRouteContributions(routes = {}) {
  return [
    ...createPhaseContributions("public", PUBLIC_ROUTES, routes),
    ...createPhaseContributions("pre-auth", PRE_AUTH_ROUTES, routes),
    ...createPhaseContributions("protected", PROTECTED_ROUTES, routes)
  ];
}

function createPhaseContributions(phase, definitions, routes) {
  return definitions.map(([id, routeName, method], index) => ({
    id,
    phase,
    order: index * 10,
    handle: (...args) => routes[routeName][method](...args)
  }));
}

module.exports = {
  createDefaultApiRouteContributions
};
