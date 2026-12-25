"use strict";

function createRetrievalProjectionContractAdapters({
  applicationModuleCatalog,
  relationEnabled = true
} = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Retrieval projection application module catalog is required");
  }
  const execute = (kind, name, message = {}, context) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    ...(context ? { context } : {}),
    message
  });
  const contentRelationService = Object.freeze({
    isEnabled: () => relationEnabled === true,
    getEntityRelations: (message) => execute("query", "retrieval.relation.entity", message),
    getEntityGraph: (message) => execute("query", "retrieval.relation.entity-graph", message),
    findReportEntriesByConcept: (message) => execute(
      "query", "retrieval.relation.report-matches", message
    ),
    getQueryMetrics: () => execute("query", "retrieval.relation.metrics"),
    getQualitySnapshot: () => execute("query", "retrieval.relation.quality"),
    previewConnectionCanary: (message) => execute("query", "retrieval.relation.canary", message),
    listCandidates: (message) => execute("query", "retrieval.relation.candidates", message),
    listProjectionTasks: (message) => execute(
      "query", "retrieval.relation.projection-tasks", message
    ),
    listFeedback: (message) => execute("query", "retrieval.relation.feedback.list", message),
    projectEntry: (entryId, options) => execute(
      "command", "retrieval.relation.project-entry", { entryId, options }
    ),
    extractEntry: (entryId, options) => execute(
      "command", "retrieval.relation.extract-entry", { entryId, options }
    ),
    enqueueEntryConnections: (entryId, options) => execute(
      "command", "retrieval.relation.enqueue-connections", { entryId, options }
    ),
    enqueueEntry: (entryId, options) => execute(
      "command", "retrieval.relation.enqueue-entry", { entryId, options }
    ),
    retractEntry: (entryId) => execute(
      "command", "retrieval.relation.retract-entry", { entryId }
    ),
    invalidateSource: (sourceId) => execute(
      "command", "retrieval.relation.invalidate-source", { sourceId }
    ),
    restoreSource: (sourceId) => execute(
      "command", "retrieval.relation.restore-source", { sourceId }
    ),
    reviewCandidate: (candidateId, action, options) => execute(
      "command", "retrieval.relation.review-candidate", { candidateId, action, options }
    ),
    recordFeedback: (message) => execute("command", "retrieval.relation.feedback.record", message)
  });
  const researchGraphService = Object.freeze({
    getReportGraph: (entryId, options) => execute(
      "query", "retrieval.graph.report", { entryId, options }
    ),
    getIndustryReportGraph: (message) => execute("query", "retrieval.graph.industry", message),
    getKnowledgeRelationCandidates: (message) => execute(
      "query", "retrieval.graph.knowledge-candidates", message
    ),
    confirmKnowledgeRelationCandidate: (candidate, options) => execute(
      "command", "retrieval.graph.confirm-candidate", { candidate, options }
    ),
    ignoreKnowledgeRelationCandidate: (candidate, options) => execute(
      "command", "retrieval.graph.ignore-candidate", { candidate, options }
    ),
    rebuildReportGraph: (entryId, options) => execute(
      "command", "retrieval.graph.rebuild-report", { entryId, options }
    )
  });
  const recommendationService = Object.freeze({
    read: (message) => execute("query", "retrieval.recommendation.read", message),
    enqueue: (message) => execute("command", "retrieval.recommendation.enqueue", message),
    invalidate: (message) => execute("command", "retrieval.recommendation.invalidate", message)
  });
  return Object.freeze({
    contentRelationService,
    researchGraphService,
    recommendationService,
    searchIndexService: Object.freeze({
      invalidateEntry: (entryId) => execute(
        "command", "retrieval.index.invalidate-entry", { entryId }
      ),
      deleteBySourceIdsIfUnreferenced: (sourceIds) => execute(
        "command", "retrieval.index.delete-unreferenced-sources", { sourceIds }
      )
    }),
    wikiSearchService: Object.freeze({
      searchWikiEntries: (message, context) => execute("query", "retrieval.wiki.search", message, context)
    }),
    companySimilarityService: createSimilarityAdapter(execute, "wiki_entry"),
    usCompanySimilarityService: createSimilarityAdapter(execute, "us_company")
  });
}

function createSimilarityAdapter(execute, refType) {
  return Object.freeze({
    findSimilarCompanies: (entryId, options) => execute(
      "query", "retrieval.similarity.find", { refType, entryId, options }
    ),
    recordFeedback: (payload) => execute(
      "command", "retrieval.similarity.feedback", { refType, payload }
    )
  });
}

module.exports = { createRetrievalProjectionContractAdapters };
