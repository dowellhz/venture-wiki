"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRetrievalProjectionContractAdapters
} = require("../server/server-retrieval-projection-contract-adapter.js");

test("retrieval projection adapter preserves route service shapes over versioned contracts", async () => {
  const calls = [];
  const adapters = createRetrievalProjectionContractAdapters({
    relationEnabled: false,
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        return { ok: true, name: request.name };
      }
    }
  });

  assert.equal(adapters.contentRelationService.isEnabled(), false);
  await adapters.contentRelationService.getEntityRelations({ refId: "entry_1" });
  await adapters.contentRelationService.projectEntry("entry_1", { actor: "admin" });
  await adapters.contentRelationService.enqueueEntry("entry_1", { actor: "event" });
  await adapters.contentRelationService.retractEntry("entry_1");
  await adapters.contentRelationService.reviewCandidate("candidate_1", "confirm", { actor: "admin" });
  await adapters.contentRelationService.listFeedback({ ownerRefId: "entry_1" });
  await adapters.contentRelationService.recordFeedback({ relationId: "relation_1", decision: "confirm" });
  await adapters.researchGraphService.getReportGraph("entry_1", { depth: 2 });
  await adapters.recommendationService.enqueue({ recommendationType: "report_further_reading" });
  await adapters.recommendationService.invalidate({ subjectRefId: "entry_1" });
  await adapters.searchIndexService.invalidateEntry("entry_1");
  await adapters.searchIndexService.deleteBySourceIdsIfUnreferenced(["source_1"]);
  await adapters.wikiSearchService.searchWikiEntries({ query: "示例公司", limit: 5 });
  await adapters.companySimilarityService.findSimilarCompanies("entry_1", { limit: 5 });
  await adapters.usCompanySimilarityService.recordFeedback({ candidateId: "us_2" });

  assert.deepEqual(calls, [
    query("retrieval.relation.entity", { refId: "entry_1" }),
    command("retrieval.relation.project-entry", { entryId: "entry_1", options: { actor: "admin" } }),
    command("retrieval.relation.enqueue-entry", { entryId: "entry_1", options: { actor: "event" } }),
    command("retrieval.relation.retract-entry", { entryId: "entry_1" }),
    command("retrieval.relation.review-candidate", {
      candidateId: "candidate_1", action: "confirm", options: { actor: "admin" }
    }),
    query("retrieval.relation.feedback.list", { ownerRefId: "entry_1" }),
    command("retrieval.relation.feedback.record", {
      relationId: "relation_1", decision: "confirm"
    }),
    query("retrieval.graph.report", { entryId: "entry_1", options: { depth: 2 } }),
    command("retrieval.recommendation.enqueue", { recommendationType: "report_further_reading" }),
    command("retrieval.recommendation.invalidate", { subjectRefId: "entry_1" }),
    command("retrieval.index.invalidate-entry", { entryId: "entry_1" }),
    command("retrieval.index.delete-unreferenced-sources", { sourceIds: ["source_1"] }),
    query("retrieval.wiki.search", { query: "示例公司", limit: 5 }),
    query("retrieval.similarity.find", {
      refType: "wiki_entry", entryId: "entry_1", options: { limit: 5 }
    }),
    command("retrieval.similarity.feedback", {
      refType: "us_company", payload: { candidateId: "us_2" }
    })
  ]);
});

test("retrieval projection adapter requires an application module catalog", () => {
  assert.throws(
    () => createRetrievalProjectionContractAdapters(),
    /application module catalog is required/
  );
});

function query(name, message) {
  return { kind: "query", name, version: 1, message };
}

function command(name, message) {
  return { kind: "command", name, version: 1, message };
}
