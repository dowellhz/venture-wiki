"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEmbeddingRagService } = require("../rag/embedding-rag/embedding-rag-service.js");
const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");

function fixture() {
  let data = {}, ledger, calls = 0, searches = 0, index = "one", failSection = false;
  const material = () => ({ title: "Notes", type: "note", text: "Evidence about enterprise software and business progress." });
  const provider = createEmbeddingProvider({ readLocalEmbeddingConfig: () => ({ enabled: false }),
    readEmbeddingConfig: () => ({ enabled: true, endpoint: "https://fixture.test", model: "m", provider: "fixture" }),
    fetchImpl: async (_url, request) => { calls++; const { input } = JSON.parse(request.body);
      return { ok: true, json: async () => ({ data: input.map((_text, i) => ({ index: i, embedding: [1, 0] })) }) };
    }
  });
  const service = () => createEmbeddingRagService({ templates: { note: ["One", "Two"] },
    intakeRules: { rag: { enabledOverLength: 1 }, maxModelInputLength: 10000 },
    normalizeWikiText: text => text, cleanPublicPageText: text => text, embeddingProvider: provider,
    vectorStore: { isEnabled: () => true, readIndexRevision: async () => index, search: async () => {
      searches++; if (failSection && searches === 8) throw new Error("section offline");
      return [{ id: "e", source_id: "s", score: 1, content: "database evidence" }];
    } }
  });
  const context = () => ({ radarBusinessTaskId: "original", checkpointData: structuredClone(data),
    checkpoint: async patch => { data = { ...data, ...structuredClone(patch) }; return { ok: true }; },
    modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: String(calls),
      policy: { maxCalls: 5, maxTokens: 100000, maxDurationMs: 60000 }, checkpoint: ledger,
      saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }) });
  return { service, material, context, calls: () => calls, searches: () => searches, ledger: () => ledger,
    setIndex: value => { index = value; }, failSection: () => { failSection = true; } };
}

test("actual RAG builder restores all retrieval stages without new embeddings or database searches", async () => {
  const f = fixture();
  const first = await f.service().buildModelInput(f.material(), f.context());
  const calls = f.calls(), searches = f.searches();
  assert.equal(calls, 5);
  assert.equal(await f.service().buildModelInput(f.material(), f.context()), first);
  assert.equal(f.calls(), calls); assert.equal(f.searches(), searches);
  f.setIndex("two");
  assert.equal(await f.service().buildModelInput(f.material(), f.context()), first);
  assert.equal(f.calls(), 5, "index invalidation reuses query vectors even with exhausted original budget");
  assert(f.searches() > searches, "index change still executes fresh database searches");
  await assert.rejects(f.service().buildModelInput({ ...f.material(), title: "changed" }, f.context()), { code: "MODEL_BUDGET_EXHAUSTED" });
});

test("a later section failure resumes only that section and retains original paid calls", async () => {
  const f = fixture(); f.failSection();
  await assert.rejects(f.service().buildModelInput(f.material(), f.context()), /section offline/);
  assert.equal(f.calls(), 5);
  const input = await f.service().buildModelInput(f.material(), f.context());
  assert.match(input, /database evidence/);
  assert.equal(f.calls(), 5);
  assert.equal(f.ledger().calls.length, 5);
});

test("embedding checkpoint identity follows endpoint/options but excludes credential rotation", async () => {
  let endpoint = "https://first.test", apiKey = "secret-one", encoding = "float";
  const provider = createEmbeddingProvider({ readLocalEmbeddingConfig: () => ({ enabled: false }),
    readEmbeddingConfig: () => ({ enabled: true, endpoint, apiKey, model: "m", payloadExtras: { encoding_format: encoding } }) });
  const first = await provider.resolveCheckpointIdentity();
  apiKey = "secret-two";
  assert.deepEqual(await provider.resolveCheckpointIdentity(), first);
  assert.doesNotMatch(JSON.stringify(first), /secret/);
  endpoint = "https://second.test";
  assert.notDeepEqual(await provider.resolveCheckpointIdentity(), first);
  const second = await provider.resolveCheckpointIdentity(); encoding = "base64";
  assert.notDeepEqual(await provider.resolveCheckpointIdentity(), second);
  assert.equal((await provider.resolveCheckpointIdentity({ externalEmbeddingDisabled: true })).external.enabled, false);
});

test("reranker degradation marks stage incomplete while retaining scored candidates", async () => {
  const { createRerankerService } = require("../rag/reranker-service.js");
  const ragStageState = {};
  const service = createRerankerService({ enabled: true, execute: async () => { throw new Error("runtime unavailable"); } });
  const result = await service.rerank({ query: "query", items: [{ text: "a" }, { text: "b" }], context: { ragStageState } });
  assert.equal(result.length, 2);
  assert.equal(ragStageState.incomplete, true);
  assert.equal((await service.resolveCheckpointIdentity()).enabled, true);
});
