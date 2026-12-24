"use strict";

const { Result } = require("../shared/result.js");
const { entrySearchSourceId } = require("../entry/entry-search-index-service.js");
const { createWikiSearchService } = require("../entry/wiki-search-service.js");
const { createRelationFeedbackService } = require("../content-relation/relation-feedback-service.js");

function createRetrievalSearchIndexPort(vectorStore) {
  if (!vectorStore) return null;
  return Object.freeze({
    invalidateEntry: async (entryId) => {
      if (typeof vectorStore.isEnabled === "function" && !vectorStore.isEnabled()) {
        return Result.ok({ skipped: true, reason: "vector-store-disabled" });
      }
      if (typeof vectorStore.deleteBySourceIds !== "function") {
        return Result.fail("Search index deletion unavailable", { unavailable: true });
      }
      return vectorStore.deleteBySourceIds([entrySearchSourceId(entryId)]);
    },
    deleteSourcesIfUnreferenced: (sourceIds) => (
      typeof vectorStore.deleteBySourceIdsIfUnreferenced === "function"
        ? vectorStore.deleteBySourceIdsIfUnreferenced(sourceIds)
        : Result.fail("Conditional search index deletion unavailable", { unavailable: true })
    )
  });
}

function createRetrievalWikiSearchPort(deps = {}) {
  return createWikiSearchService(deps);
}

function createRetrievalContentRelationPort(service, repository) {
  if (!service) return null;
  const feedback = createRelationFeedbackService({ repository });
  return Object.freeze({
    ...service,
    listFeedback: feedback.list,
    recordFeedback: feedback.record
  });
}

function createDeferredWikiLintPort(container, repository) {
  const call = (method, args) => container.get("wikiLintService")[method](...args);
  return Object.freeze({
    readStatus: (options) => typeof repository?.readLintStatus === "function"
      ? repository.readLintStatus(options)
      : Result.fail("Wiki Lint status unavailable", { unavailable: true }),
    runLint: (...args) => call("runLint", args),
    applyFinding: (...args) => call("applyFinding", args),
    prepareRemediationPatch: (...args) => call("prepareRemediationPatch", args),
    applyRemediationPatch: (...args) => call("applyRemediationPatch", args),
    updateConfig: (...args) => call("updateConfig", args),
    invalidateCache: (...args) => call("invalidateCache", args)
  });
}

module.exports = {
  createDeferredWikiLintPort,
  createRetrievalContentRelationPort,
  createRetrievalSearchIndexPort,
  createRetrievalWikiSearchPort
};
