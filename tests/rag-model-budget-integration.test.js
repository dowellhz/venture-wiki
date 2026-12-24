"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
const { createRerankerService } = require("../rag/reranker-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createRetrievalService } = require("../rag/embedding-rag/retrieval-service.js");
test("embedding and uncached reranking consume the same original budget while cache hits do not", async () => {
  let fetches = 0, reranks = 0, ledger;
  const context = { modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: "one",
    policy: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 },
    saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }) };
  const provider = createEmbeddingProvider({ readLocalEmbeddingConfig: () => ({ enabled: false }),
    readEmbeddingConfig: () => ({ enabled: true, endpoint: "https://model.test", provider: "fixture", model: "m" }),
    fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [1, 0] }] }) }; }
  });
  const reranker = createRerankerService({ enabled: true, model: "m",
    execute: async () => { reranks++; return { stdout: '{"scores":[0.1,0.9]}' }; } });
  await provider.embedTexts(["evidence"], context);
  const request = { context, query: "query", items: [{ text: "one" }, { text: "two" }] };
  await reranker.rerank(request); await reranker.rerank(request);
  await assert.rejects(provider.embedTexts(["changed"], context), { code: "MODEL_BUDGET_EXHAUSTED" });
  await assert.rejects(reranker.rerank({ ...request, query: "changed" }), { code: "MODEL_BUDGET_EXHAUSTED" });
  assert.equal(fetches, 1); assert.equal(reranks, 1); assert.equal(provider.resolveProviderName(), "fixture");
  assert.deepEqual(ledger.calls.map(value => value.operation), ["rag_embedding", "rag_rerank"]);
});
test("retrieval forwards original budget to embeddings and reranker", async () => {
  const context = { modelCallBudget: {} }; let embeddings = 0, reranks = 0;
  const service = createRetrievalService({
    embedTexts: async (_texts, options) => { assert.equal(options.modelCallBudget, context.modelCallBudget); embeddings++; return [[1, 0]]; },
    rerankerService: { rerank: async options => { assert.equal(options.context.modelCallBudget, context.modelCallBudget); reranks++; return options.items; } }
  });
  await service.retrieveChunks([{ index: 0, text: "evidence" }], [{ text: "query" }], context);
  assert.equal(embeddings, 2); assert.equal(reranks, 1);
});

test("RAG input builder preserves the budget across chunk, database and section retrieval", async () => {
  const { createEmbeddingRagService } = require("../rag/embedding-rag/embedding-rag-service.js");
  const budget = {}; let embeddings = 0, reranks = 0;
  const service = createEmbeddingRagService({ templates: { 公司: ["CEO"] },
    intakeRules: { rag: { enabledOverLength: 5 }, maxModelInputLength: 10000 },
    normalizeWikiText: text => text, cleanPublicPageText: text => text,
    embeddingProvider: { embedTexts: async (texts, context) => {
      assert.equal(context.modelCallBudget, budget); embeddings++; return texts.map(() => [1, 0]);
    }, resolveProviderName: () => "fixture" },
    vectorStore: { isEnabled: () => true, search: async () => [{ id: "one", content: "company evidence", score: 1 }] },
    rerankerService: { rerank: async options => { assert.equal(options.context.modelCallBudget, budget); reranks++; return options.items; } }
  });
  const result = await service.buildModelInput({ companyName: "Acme", text: "Company provides enterprise software services." }, { modelCallBudget: budget });
  assert(result.length > 0); assert(embeddings > 3); assert(reranks > 2);
});
