"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { runBudgetedRagCall } = require("../rag/rag-model-budget-call.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { validateEmbeddingVectors, validateRerankerScores } = require("../rag/rag-model-result-checkpoint.js");

function fixture() {
  let ledger, data = {}, calls = 0;
  const context = () => ({ radarBusinessTaskId: "original", checkpointData: structuredClone(data),
    checkpoint: async patch => { data = { ...data, ...structuredClone(patch) }; return { ok: true }; },
    modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: String(calls), checkpoint: ledger,
      policy: { maxCalls: 1, maxTokens: 10000, maxDurationMs: 60000 },
      saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }) });
  const request = (ctx = context()) => ({ context: ctx, operation: "rag_embedding", model: "m",
    input: { texts: ["evidence"], endpoint: "https://one.test" }, validate: value => validateEmbeddingVectors(value, 1),
    run: async () => { calls++; return [[1, 0]]; } });
  return { context, request, data: () => data, calls: () => calls };
}

test("RAG vectors restore before reservation from the original exhausted ledger", async () => {
  const f = fixture();
  await runBudgetedRagCall(f.request());
  assert.deepEqual(await runBudgetedRagCall(f.request()), [[1, 0]]);
  assert.equal(f.calls(), 1);
  await assert.rejects(runBudgetedRagCall({ ...f.request(), input: { texts: ["different"] } }), { code: "MODEL_BUDGET_EXHAUSTED" });
  await assert.rejects(runBudgetedRagCall({ ...f.request(), model: "different" }), { code: "MODEL_BUDGET_EXHAUSTED" });
});

test("corrupt vector checkpoint cannot be restored or obtain replacement free calls", async () => {
  const f = fixture(); await runBudgetedRagCall(f.request());
  Object.values(f.data())[0].artifactsByStage.response.result.value[0][0] = 0.5;
  const context = f.context();
  await assert.rejects(runBudgetedRagCall(f.request(context)), { code: "RAG_CHECKPOINT_RECOVERY_UNCONFIRMED" });
  assert.equal(context.modelCallWarnings[0].code, "RAG_MODEL_CHECKPOINT_INVALID");
  assert.equal(f.calls(), 1);
});

test("unconfirmed vector save preserves output and exhausted budget without claiming recovery", async () => {
  const f = fixture(), context = f.context();
  context.checkpoint = async () => ({ ok: false, error: "offline" });
  assert.deepEqual(await runBudgetedRagCall(f.request(context)), [[1, 0]]);
  assert.equal(context.modelCallWarnings[0].code, "RAG_MODEL_CHECKPOINT_UNCONFIRMED");
  assert.deepEqual(f.data(), {});
  await assert.rejects(runBudgetedRagCall(f.request()), { code: "MODEL_BUDGET_EXHAUSTED" });
});

test("uncertain settlement warning survives a confirmed result checkpoint and replay", async () => {
  const f = fixture(), context = f.context();
  context.modelCallBudget.settle = async () => { throw new Error("settlement offline"); };
  await runBudgetedRagCall(f.request(context));
  assert.equal(context.modelCallWarnings[0].code, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED");
  const next = f.context();
  assert.deepEqual(await runBudgetedRagCall(f.request(next)), [[1, 0]]);
  assert.equal(next.modelCallWarnings[0].code, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED");
  assert.equal(f.calls(), 1);
});

test("vector and reranker schemas reject malformed shapes before reusable persistence", () => {
  for (const vectors of [[[NaN]], [[1], [1, 2]], [[]], [null], [["1"]]]) {
    assert.throws(() => validateEmbeddingVectors(vectors, vectors.length), /finite vectors/);
  }
  assert.throws(() => validateRerankerScores([Infinity], 1), /non-finite/);
  assert.throws(() => validateRerankerScores([], 1), /count mismatch/);
});

test("reranker restores scores after service recreation without spending the original budget again", async () => {
  const { createRerankerService } = require("../rag/reranker-service.js");
  const f = fixture(); let executions = 0;
  const create = () => createRerankerService({ enabled: true, model: "m", execute: async () => {
    executions++; return { stdout: '{"scores":[0.1,0.9]}' };
  } });
  const request = () => ({ query: "q", items: [{ text: "one" }, { text: "two" }], context: f.context() });
  const first = await create().rerank(request());
  assert.deepEqual(await create().rerank(request()), first);
  assert.equal(executions, 1);
  await assert.rejects(create().rerank({ ...request(), query: "changed" }), { code: "MODEL_BUDGET_EXHAUSTED" });
});

test("unconfirmed artifact lookup never reserves or calls embedding even with available budget", async () => {
  const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
  for (const rejects of [false, true]) {
    let fetches = 0, reserves = 0, healthy = false;
    const provider = createEmbeddingProvider({
      readLocalEmbeddingConfig: () => ({ enabled: false }),
      readEmbeddingConfig: () => ({ enabled: true, model: "m", endpoint: "https://fixture.invalid", apiKey: "test" }),
      fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [1, 0] }] }) }; }
    });
    const context = { radarBusinessTaskId: "task", checkpointData: {}, checkpoint: async () => ({ ok: true }),
      modelArtifactStore: { find: async () => {
        if (healthy) return { ok: true, found: false };
        if (rejects) throw new Error("storage offline");
        return { ok: false, error: "storage offline" };
      } },
      modelCallBudget: { reserve: async () => { reserves++; return { ok: true, reservationId: "r" }; }, settle: async () => ({ ok: true }) }
    };
    await assert.rejects(provider.embedTexts(["evidence"], context), { code: "RAG_CHECKPOINT_RECOVERY_UNCONFIRMED", modelBudgetBlocked: true });
    assert.equal(fetches, 0);
    assert.equal(reserves, 0);
    healthy = true;
    assert.deepEqual(await provider.embedTexts(["evidence"], context), [[1, 0]]);
    assert.equal(fetches, 1, "storage recovery must not leave the embedding provider disabled");
    assert.equal(reserves, 1);
  }
});
