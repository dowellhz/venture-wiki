"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");

test("same local path with new content invalidates vectors without granting a new budget", async () => {
  let revision = "v1", ledger, data = {}, calls = 0;
  const provider = createEmbeddingProvider({
    readLocalEmbeddingConfig: () => ({ enabled: true, modelPath: "/model", runner: "/runner", python: "python" }),
    readEmbeddingConfig: () => ({ enabled: false }),
    readLocalModelRevision: async roots => { assert.deepEqual(roots, ["/model", "/runner"]); return revision; },
    executeLocalEmbedding: async () => { calls++; return [[1, 0]]; }
  });
  const context = () => ({ radarBusinessTaskId: "original", checkpointData: structuredClone(data),
    checkpoint: async patch => { data = { ...data, ...structuredClone(patch) }; return { ok: true }; },
    modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: "attempt", checkpoint: ledger,
      policy: { maxCalls: 1, maxTokens: 10000, maxDurationMs: 60000 },
      saveCheckpoint: async next => { ledger = structuredClone(next); return { ok: true }; } }) });
  const before = await provider.resolveCheckpointIdentity();
  assert.deepEqual(await provider.embedTexts(["evidence"], context()), [[1, 0]]);
  assert.deepEqual(await provider.embedTexts(["evidence"], context()), [[1, 0]]);
  assert.equal(calls, 1);
  revision = "v2";
  assert.notDeepEqual(await provider.resolveCheckpointIdentity(), before);
  await assert.rejects(provider.embedTexts(["evidence"], context()), { code: "MODEL_BUDGET_EXHAUSTED" });
  assert.equal(calls, 1);
});

test("unknown or changing local content cannot fall back or checkpoint a mismatched vector", async () => {
  let revision = "v1", mode = "unavailable", calls = 0;
  const provider = createEmbeddingProvider({
    readLocalEmbeddingConfig: () => ({ enabled: true, modelPath: "/model", runner: "/runner", python: "python" }),
    readEmbeddingConfig: () => assert.fail("do not switch provider after revision failure"),
    readLocalModelRevision: async () => { if (mode === "unavailable") throw new Error("missing model"); return revision; },
    executeLocalEmbedding: async () => { calls++; revision = "v2"; return [[1, 0]]; }
  });
  const context = { radarBusinessTaskId: "task", checkpointData: {},
    checkpoint: async () => assert.fail("changed model result is not reusable") };
  await assert.rejects(provider.embedTexts(["evidence"], context), { code: "LOCAL_MODEL_REVISION_UNAVAILABLE" });
  assert.equal(calls, 0);
  mode = "changed";
  await assert.rejects(provider.embedTexts(["evidence"], context), /changed during execution/);
  assert.equal(calls, 1);
});

test("local vector bundle retains the content revision used during generation", async () => {
  let revision = "v1";
  const provider = createEmbeddingProvider({
    readLocalEmbeddingConfig: () => ({ enabled: true, modelPath: "/model", runner: "/runner" }),
    readEmbeddingConfig: () => ({ enabled: false }),
    readLocalModelRevision: async () => revision,
    executeLocalEmbedding: async () => [[1, 0]]
  });
  const result = await provider.embedTextsWithIdentity(["evidence"]);
  revision = "v2";
  assert.equal(result.identity.revision, "v1");
  assert.equal((await provider.resolveEmbeddingIdentity()).revision, "v2");
  assert.deepEqual(result.vectors, [[1, 0]]);
});

test("external identity changes with endpoint but excludes credentials", async () => {
  let endpoint = "https://model-a.invalid/embeddings", apiKey = "first";
  const provider = createEmbeddingProvider({
    readLocalEmbeddingConfig: () => ({ enabled: false }),
    readEmbeddingConfig: () => ({ enabled: true, provider: "test", model: "same-name", endpoint, apiKey }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ embedding: [1, 0] }] }) })
  });
  const original = await provider.resolveEmbeddingIdentity();
  apiKey = "rotated";
  assert.deepEqual(await provider.resolveEmbeddingIdentity(), original);
  const result = await provider.embedTextsWithIdentity(["evidence"]);
  endpoint = "https://model-b.invalid/embeddings";
  assert.deepEqual(result.identity, original);
  assert.notEqual((await provider.resolveEmbeddingIdentity()).revision, original.revision);
});
