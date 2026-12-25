"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createRetrievalProjectionContractAdapters } = require("../server/server-retrieval-projection-contract-adapter.js");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  RETRIEVAL_QA_MODULE_CAPABILITIES,
  createRetrievalQaModule
} = require("../qa/module.js");

test("retrieval QA module answers through a versioned read contract", async () => {
  const calls = [];
  const capability = RETRIEVAL_QA_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.ENGINE]: {
        answerQuestion: async (message) => {
          calls.push(message);
          return { ok: true, answer: "基于来源的回答" };
        }
      }
    },
    modules: [createRetrievalQaModule()]
  });
  const result = await catalog.executeContract({
    kind: "query",
    name: "qa.answer",
    version: 1,
    message: { question: "这家公司做什么？", entryId: "entry_1" }
  });

  assert.deepEqual(result, { ok: true, answer: "基于来源的回答" });
  assert.deepEqual(calls, [{ question: "这家公司做什么？", entryId: "entry_1" }]);
  const service = catalog.getCapability(capability.SERVICE);
  assert.equal("writeEntry" in service, false);
  assert.equal("publish" in service, false);
});

test("retrieval QA module owns relation graph recommendation and similarity contracts", async () => {
  const calls = [];
  const capability = RETRIEVAL_QA_MODULE_CAPABILITIES;
  const record = (name, result = { ok: true }) => async (...args) => {
    calls.push([name, ...args]);
    return result;
  };
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.ENGINE]: { answerQuestion: async () => ({ ok: true }) },
      [capability.RELATION]: {
        getEntityRelations: record("relations"),
        projectEntry: record("project"),
        enqueueEntry: record("enqueue-entry"),
        retractEntry: record("retract-entry"),
        listFeedback: record("list-feedback", []),
        recordFeedback: record("record-feedback")
      },
      [capability.RESEARCH_GRAPH]: {
        getReportGraph: record("graph")
      },
      [capability.RECOMMENDATION]: {
        read: record("recommendation"),
        invalidate: record("invalidate-recommendation")
      },
      [capability.SEARCH_INDEX]: {
        invalidateEntry: record("invalidate-index"),
        deleteSourcesIfUnreferenced: record("delete-unreferenced")
      },
      [capability.WIKI_SEARCH]: {
        searchWikiEntries: record("wiki-search")
      },
      [capability.COMPANY_SIMILARITY]: {
        findSimilarCompanies: record("cn-similarity")
      },
      [capability.US_COMPANY_SIMILARITY]: {
        findSimilarCompanies: record("us-similarity")
      }
    },
    modules: [createRetrievalQaModule()]
  });

  await catalog.executeContract({
    kind: "query", name: "retrieval.relation.entity", version: 1,
    message: { refType: "wiki_entry", refId: "entry_1" }
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.relation.project-entry", version: 1,
    message: { entryId: "entry_1", options: { actor: "admin" } }
  });
  await catalog.executeContract({
    kind: "query", name: "retrieval.graph.report", version: 1,
    message: { entryId: "entry_1", options: { depth: 1 } }
  });
  await catalog.executeContract({
    kind: "query", name: "retrieval.recommendation.read", version: 1,
    message: { recommendationType: "report_further_reading" }
  });
  await catalog.executeContract({
    kind: "query", name: "retrieval.similarity.find", version: 1,
    message: { refType: "us_company", entryId: "us_1", options: { limit: 5 } }
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.relation.enqueue-entry", version: 1,
    message: { entryId: "entry_1", options: { actor: "event" } }
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.relation.retract-entry", version: 1,
    message: { entryId: "entry_1" }
  });
  await catalog.executeContract({
    kind: "query", name: "retrieval.relation.feedback.list", version: 1,
    message: { ownerRefId: "entry_1" }
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.relation.feedback.record", version: 1,
    message: { relationId: "relation_1", decision: "confirm" }
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.recommendation.invalidate", version: 1,
    message: { subjectRefType: "wiki_entry", subjectRefId: "entry_1" }
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.index.invalidate-entry", version: 1,
    message: { entryId: "entry_1" }
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.index.delete-unreferenced-sources", version: 1,
    message: { sourceIds: ["source_1"] }
  });
  await catalog.executeContract({
    kind: "query", name: "retrieval.wiki.search", version: 1,
    message: { query: "示例公司", limit: 5 }
  });

  assert.deepEqual(calls, [
    ["relations", { refType: "wiki_entry", refId: "entry_1" }],
    ["project", "entry_1", { actor: "admin" }],
    ["graph", "entry_1", { depth: 1 }],
    ["recommendation", { recommendationType: "report_further_reading" }],
    ["us-similarity", "us_1", { limit: 5 }],
    ["enqueue-entry", "entry_1", { actor: "event" }],
    ["retract-entry", "entry_1"],
    ["list-feedback", { ownerRefId: "entry_1" }],
    ["record-feedback", { relationId: "relation_1", decision: "confirm" }],
    ["invalidate-recommendation", { subjectRefType: "wiki_entry", subjectRefId: "entry_1" }],
    ["invalidate-index", "entry_1"],
    ["delete-unreferenced", ["source_1"]],
    ["wiki-search", { query: "示例公司", limit: 5 }]
  ]);
});

test("retrieval projection contracts fail closed when an optional owner port is absent", async () => {
  const capability = RETRIEVAL_QA_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.ENGINE]: { answerQuestion: async () => ({ ok: true }) }
    },
    modules: [createRetrievalQaModule()]
  });

  const result = await catalog.executeContract({
    kind: "query", name: "retrieval.relation.entity", version: 1,
    message: { refId: "entry_1" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.unavailable, true);
});

test("retrieval QA module owns Legal Workspace contracts and preserves execution context", async () => {
  const calls = [];
  const capability = RETRIEVAL_QA_MODULE_CAPABILITIES;
  const context = { currentUser: { username: "legal-admin" } };
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.ENGINE]: { answerQuestion: async () => ({ ok: true }) },
      [capability.LEGAL_WORKSPACE]: {
        listCollections: async (receivedContext) => {
          calls.push(["list", receivedContext]);
          return { ok: true };
        },
        addFile: async (...args) => {
          calls.push(["add-file", ...args]);
          return { ok: true };
        },
        getCitationLocator: async (...args) => {
          calls.push(["locator", ...args]);
          return { ok: true };
        }
      }
    },
    modules: [createRetrievalQaModule()]
  });

  await catalog.executeContract({
    kind: "query", name: "retrieval.legal.collections", version: 1, message: {}, context
  });
  await catalog.executeContract({
    kind: "command", name: "retrieval.legal.collection.add-file", version: 1,
    message: { collectionId: "collection_1", input: { filename: "contract.pdf" } }, context
  });
  await catalog.executeContract({
    kind: "query", name: "retrieval.legal.citation.locator", version: 1,
    message: { fileId: "file_1", pageNumber: "2" }, context
  });

  assert.deepEqual(calls, [
    ["list", context],
    ["add-file", "collection_1", { filename: "contract.pdf" }, context],
    ["locator", "file_1", "2", context]
  ]);
});

test("search passes request-specific preview callbacks through the application contract", async () => {
  const capability = RETRIEVAL_QA_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.ENGINE]: { answerQuestion: async () => ({ ok: true }) },
      [capability.WIKI_SEARCH]: {
        searchWikiEntries: async (message, context) => {
          assert.deepEqual(message, { query: "Acme" });
          context.onTextResults(["Acme"]);
          return { ok: true };
        }
      }
    },
    modules: [createRetrievalQaModule()]
  });
  const { wikiSearchService } = createRetrievalProjectionContractAdapters({ applicationModuleCatalog: catalog });
  const rows = [];
  await wikiSearchService.searchWikiEntries({ query: "Acme" }, { onTextResults: names => rows.push(...names) });
  assert.deepEqual(rows, ["Acme"]);
  await catalog.dispose();
});
