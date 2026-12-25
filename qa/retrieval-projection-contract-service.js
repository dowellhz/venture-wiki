"use strict";

const { Result } = require("../shared/result.js");

const RETRIEVAL_PROJECTION_CONTRACTS = Object.freeze([
  query("retrieval.relation.entity"),
  query("retrieval.relation.entity-graph"),
  query("retrieval.relation.report-matches"),
  query("retrieval.relation.metrics"),
  query("retrieval.relation.quality"),
  query("retrieval.relation.canary"),
  query("retrieval.relation.candidates"),
  query("retrieval.relation.projection-tasks"),
  query("retrieval.relation.feedback.list"),
  command("retrieval.relation.project-entry"),
  command("retrieval.relation.extract-entry"),
  command("retrieval.relation.enqueue-connections"),
  command("retrieval.relation.enqueue-entry"),
  command("retrieval.relation.retract-entry"),
  command("retrieval.relation.invalidate-source"),
  command("retrieval.relation.restore-source"),
  command("retrieval.relation.review-candidate"),
  command("retrieval.relation.feedback.record"),
  query("retrieval.graph.report"),
  query("retrieval.graph.industry"),
  query("retrieval.graph.knowledge-candidates"),
  command("retrieval.graph.confirm-candidate"),
  command("retrieval.graph.ignore-candidate"),
  command("retrieval.graph.rebuild-report"),
  query("retrieval.recommendation.read"),
  command("retrieval.recommendation.enqueue"),
  command("retrieval.recommendation.invalidate"),
  command("retrieval.index.invalidate-entry"),
  command("retrieval.index.delete-unreferenced-sources"),
  query("retrieval.wiki.search"),
  query("retrieval.similarity.find"),
  command("retrieval.similarity.feedback")
]);

function createRetrievalProjectionContractRuntime({ context = {}, capability = {} } = {}) {
  const relation = context[capability.RELATION];
  const graph = context[capability.RESEARCH_GRAPH];
  const recommendation = context[capability.RECOMMENDATION];
  const searchIndex = context[capability.SEARCH_INDEX];
  const wikiSearch = context[capability.WIKI_SEARCH];
  const companySimilarity = context[capability.COMPANY_SIMILARITY];
  const usCompanySimilarity = context[capability.US_COMPANY_SIMILARITY];
  const service = Object.freeze({
    getEntityRelations: (message) => invoke(relation, "getEntityRelations", [message]),
    getEntityGraph: (message) => invoke(relation, "getEntityGraph", [message]),
    findReportEntriesByConcept: (message) => invoke(relation, "findReportEntriesByConcept", [message]),
    getRelationMetrics: () => invoke(relation, "getQueryMetrics"),
    getRelationQuality: () => invoke(relation, "getQualitySnapshot"),
    previewRelationCanary: (message) => invoke(relation, "previewConnectionCanary", [message]),
    listRelationCandidates: (message) => invoke(relation, "listCandidates", [message]),
    listProjectionTasks: (message) => invoke(relation, "listProjectionTasks", [message]),
    listRelationFeedback: (message) => invoke(relation, "listFeedback", [message]),
    projectEntry: (message = {}) => invoke(relation, "projectEntry", [message.entryId, message.options]),
    extractEntry: (message = {}) => invoke(relation, "extractEntry", [message.entryId, message.options]),
    enqueueConnections: (message = {}) => invoke(
      relation, "enqueueEntryConnections", [message.entryId, message.options]
    ),
    enqueueEntry: (message = {}) => invoke(relation, "enqueueEntry", [message.entryId, message.options]),
    retractEntry: (message = {}) => invoke(relation, "retractEntry", [message.entryId]),
    invalidateSource: (message = {}) => invoke(relation, "invalidateSource", [message.sourceId]),
    restoreSource: (message = {}) => invoke(relation, "restoreSource", [message.sourceId]),
    reviewCandidate: (message = {}) => invoke(
      relation, "reviewCandidate", [message.candidateId, message.action, message.options]
    ),
    recordRelationFeedback: (message) => invoke(relation, "recordFeedback", [message]),
    getReportGraph: (message = {}) => invoke(graph, "getReportGraph", [message.entryId, message.options]),
    getIndustryGraph: (message) => invoke(graph, "getIndustryReportGraph", [message]),
    getKnowledgeCandidates: (message) => invoke(graph, "getKnowledgeRelationCandidates", [message]),
    confirmKnowledgeCandidate: (message = {}) => invoke(
      graph, "confirmKnowledgeRelationCandidate", [message.candidate, message.options]
    ),
    ignoreKnowledgeCandidate: (message = {}) => invoke(
      graph, "ignoreKnowledgeRelationCandidate", [message.candidate, message.options]
    ),
    rebuildReportGraph: (message = {}) => invoke(
      graph, "rebuildReportGraph", [message.entryId, message.options]
    ),
    readRecommendation: (message) => invoke(recommendation, "read", [message]),
    enqueueRecommendation: (message) => invoke(recommendation, "enqueue", [message]),
    invalidateRecommendation: (message) => invoke(recommendation, "invalidate", [message]),
    invalidateSearchIndexEntry: (message = {}) => invoke(
      searchIndex, "invalidateEntry", [message.entryId]
    ),
    deleteUnreferencedSources: (message = {}) => invoke(
      searchIndex, "deleteSourcesIfUnreferenced", [message.sourceIds]
    ),
    searchWiki: (message, context) => invoke(wikiSearch, "searchWikiEntries", context ? [message, context] : [message]),
    findSimilarity: (message = {}) => invoke(
      selectSimilarity(message.refType, companySimilarity, usCompanySimilarity),
      "findSimilarCompanies",
      [message.entryId, message.options]
    ),
    recordSimilarityFeedback: (message = {}) => invoke(
      selectSimilarity(message.refType, companySimilarity, usCompanySimilarity),
      "recordFeedback",
      [message.payload]
    )
  });
  return {
    service,
    contractHandlers: [
      handler("query", "retrieval.relation.entity", service.getEntityRelations),
      handler("query", "retrieval.relation.entity-graph", service.getEntityGraph),
      handler("query", "retrieval.relation.report-matches", service.findReportEntriesByConcept),
      handler("query", "retrieval.relation.metrics", service.getRelationMetrics),
      handler("query", "retrieval.relation.quality", service.getRelationQuality),
      handler("query", "retrieval.relation.canary", service.previewRelationCanary),
      handler("query", "retrieval.relation.candidates", service.listRelationCandidates),
      handler("query", "retrieval.relation.projection-tasks", service.listProjectionTasks),
      handler("query", "retrieval.relation.feedback.list", service.listRelationFeedback),
      handler("command", "retrieval.relation.project-entry", service.projectEntry),
      handler("command", "retrieval.relation.extract-entry", service.extractEntry),
      handler("command", "retrieval.relation.enqueue-connections", service.enqueueConnections),
      handler("command", "retrieval.relation.enqueue-entry", service.enqueueEntry),
      handler("command", "retrieval.relation.retract-entry", service.retractEntry),
      handler("command", "retrieval.relation.invalidate-source", service.invalidateSource),
      handler("command", "retrieval.relation.restore-source", service.restoreSource),
      handler("command", "retrieval.relation.review-candidate", service.reviewCandidate),
      handler("command", "retrieval.relation.feedback.record", service.recordRelationFeedback),
      handler("query", "retrieval.graph.report", service.getReportGraph),
      handler("query", "retrieval.graph.industry", service.getIndustryGraph),
      handler("query", "retrieval.graph.knowledge-candidates", service.getKnowledgeCandidates),
      handler("command", "retrieval.graph.confirm-candidate", service.confirmKnowledgeCandidate),
      handler("command", "retrieval.graph.ignore-candidate", service.ignoreKnowledgeCandidate),
      handler("command", "retrieval.graph.rebuild-report", service.rebuildReportGraph),
      handler("query", "retrieval.recommendation.read", service.readRecommendation),
      handler("command", "retrieval.recommendation.enqueue", service.enqueueRecommendation),
      handler("command", "retrieval.recommendation.invalidate", service.invalidateRecommendation),
      handler("command", "retrieval.index.invalidate-entry", service.invalidateSearchIndexEntry),
      handler(
        "command", "retrieval.index.delete-unreferenced-sources", service.deleteUnreferencedSources
      ),
      handler("query", "retrieval.wiki.search", service.searchWiki),
      handler("query", "retrieval.similarity.find", service.findSimilarity),
      handler("command", "retrieval.similarity.feedback", service.recordSimilarityFeedback)
    ]
  };
}

function invoke(service, method, args = []) {
  return typeof service?.[method] === "function"
    ? service[method](...args)
    : Result.fail(`Retrieval projection capability unavailable: ${method}`, { unavailable: true });
}

function selectSimilarity(refType, companySimilarity, usCompanySimilarity) {
  return refType === "us_company" ? usCompanySimilarity : companySimilarity;
}

function query(name) {
  return Object.freeze({ kind: "query", name, version: 1, role: "handles" });
}

function command(name) {
  return Object.freeze({ kind: "command", name, version: 1, role: "handles" });
}

function handler(kind, name, contractHandler) {
  return { kind, name, version: 1, handler: contractHandler };
}

module.exports = {
  RETRIEVAL_PROJECTION_CONTRACTS,
  createRetrievalProjectionContractRuntime
};
