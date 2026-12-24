"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildSourceDocumentFusionKey,
  fuseContextRankings
} = require("../qa/context-rank-fusion.js");
const { buildAnswerContexts } = require("../qa/context-builder.js");

test("RRF ranks cross-retriever consensus above a single-list first result", () => {
  const consensusKey = buildSourceDocumentFusionKey("source-1", "uploaded.md");
  const results = fuseContextRankings([
    {
      method: "keyword",
      contexts: [
        { id: "keyword-only", text: "keyword first", score: 999 },
        { id: "keyword-consensus", text: "shared evidence", fusionKey: consensusKey, score: 10 }
      ]
    },
    {
      method: "vector",
      contexts: [
        { id: "vector-only", text: "vector first", score: 0.99 },
        { id: "vector-consensus", text: "shared evidence", fusionKey: consensusKey, score: 0.7 }
      ]
    }
  ]);

  assert.equal(results[0].fusionKey, consensusKey);
  assert.equal(results[0].rrfMatchCount, 2);
  assert.deepEqual(results[0].rrfRanks, { keyword: 2, vector: 2 });
});

test("RRF uses list rank instead of incomparable retriever scores", () => {
  const results = fuseContextRankings([{
    method: "keyword",
    contexts: [
      { id: "rank-1", text: "first", score: 1 },
      { id: "rank-2", text: "second", score: 10000 }
    ]
  }]);

  assert.deepEqual(results.map((item) => item.id), ["rank-1", "rank-2"]);
  assert.equal(results[0].retrievalScore, 1);
  assert.ok(results[0].rrfScore > results[1].rrfScore);
});

test("RRF counts a document at most once per retriever ranking", () => {
  const fusionKey = buildSourceDocumentFusionKey("source-1", "/archive/uploaded.txt");
  const results = fuseContextRankings([
    {
      method: "vector",
      contexts: [
        { id: "chunk-1", text: "first chunk", fusionKey },
        { id: "chunk-2", text: "second chunk", fusionKey },
        { id: "next-document", text: "next document" }
      ]
    },
    {
      method: "archive",
      contexts: [
        {
          id: "archive",
          text: "archive excerpt",
          fusionKey: buildSourceDocumentFusionKey("source-1", "/other/uploaded.md")
        }
      ]
    }
  ]);

  assert.equal(results.length, 2);
  assert.equal(results[0].id, "chunk-1");
  assert.deepEqual(results[0].rrfRanks, { vector: 1, archive: 1 });
  assert.equal(results[0].rrfMatchCount, 2);
  assert.deepEqual(results[1].rrfRanks, { vector: 2 });
});

test("source priority only resolves equal RRF ranks", () => {
  const results = fuseContextRankings([
    {
      method: "keyword",
      contexts: [{ id: "web", text: "web", sourceType: "web" }]
    },
    {
      method: "vector",
      contexts: [{ id: "upload", text: "upload", sourceType: "uploaded" }]
    }
  ], {
    sourcePriority: ["uploaded", "web"]
  });

  assert.deepEqual(results.map((item) => item.id), ["upload", "web"]);
});

test("RRF keeps the highest-ranked representative for a fused document", () => {
  const fusionKey = buildSourceDocumentFusionKey("source-1", "cleaned.md");
  const results = fuseContextRankings([
    {
      method: "keyword",
      contexts: [
        { id: "other-1", text: "other" },
        { id: "other-2", text: "other" },
        { id: "keyword-representative", text: "keyword excerpt", fusionKey }
      ]
    },
    {
      method: "vector",
      contexts: [
        { id: "vector-representative", text: "vector excerpt", fusionKey }
      ]
    }
  ]);

  assert.equal(results[0].id, "vector-representative");
  assert.deepEqual(results[0].rrfRanks, { keyword: 3, vector: 1 });
});

test("answer context builder sends only RRF-fused candidates to the reranker", async () => {
  const retrievalTrace = { queries: [], steps: [] };
  let rerankItems = [];
  const contexts = await buildAnswerContexts({
    entries: [{
      id: "entry-1",
      title: "示例公司",
      type: "公司",
      status: "已发布",
      sourceIds: ["source-1"],
      summary: "示例公司提供企业软件。",
      sections: { 融资历史: "示例公司完成 A 轮融资。" }
    }],
    sources: [{
      id: "source-1",
      title: "示例公司融资材料",
      type: "上传文件",
      parsedText: "示例公司完成 A 轮融资，投资方为示例资本。"
    }]
  }, "示例公司的融资历史", {
    entryId: "entry-1",
    strategy: {
      intents: ["financing"],
      keywords: ["融资", "投资方"],
      methods: ["section", "sourceKeyword", "vector", "wiki"],
      sourcePriority: ["uploaded", "vector", "wiki"]
    },
    vectorStore: {
      isEnabled: () => true,
      search: async () => [{
        id: "vector-chunk-1",
        document_id: "source-1:document",
        source_id: "source-1",
        source_title: "示例公司融资材料",
        content: "示例公司完成 A 轮融资，投资方为示例资本。",
        score: 0.8,
        metadata: { markdownPath: "/archive/uploaded.md" }
      }]
    },
    embeddingService: {
      embedTexts: async (queries) => queries.map(() => [0.1, 0.2])
    },
    rerankerService: {
      rerank: async ({ items, limit }) => {
        rerankItems = items;
        return items.slice(0, limit);
      }
    },
    audit: { record: async () => {} },
    retrievalTrace
  });

  assert.ok(contexts.length > 0);
  assert.ok(rerankItems.length > 0);
  assert.ok(rerankItems.every((item) => Number.isFinite(item.rrfScore)));
  assert.ok(rerankItems.some((item) => item.rrfMatchCount >= 2));
  assert.deepEqual(retrievalTrace.steps.at(-1).fusion, {
    mode: "rrf",
    k: 60,
    candidates: rerankItems.length,
    candidateLimit: 20
  });
});
