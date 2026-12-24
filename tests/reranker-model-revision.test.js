"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRerankerService } = require("../rag/reranker-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const request = { query: "q", items: [{ text: "one" }, { text: "two" }] };

test("reranker content changes replace the process and invalidate score cache", async () => {
  let revision = "v1", scores = 0, closes = 0;
  const service = createRerankerService({ enabled: true, model: "/model", runner: "/runner",
    readLocalModelRevision: async roots => { assert.deepEqual(roots, ["/model", "/runner"]); return revision; },
    processClient: { score: async () => { scores++; return revision === "v1" ? [1, 0] : [0, 1]; }, close: () => { closes++; } } });
  const firstIdentity = await service.resolveCheckpointIdentity();
  assert.equal((await service.rerank(request))[0].text, "one");
  assert.equal((await service.rerankWithTrace(request)).trace.status, "cache");
  revision = "v2";
  assert.notDeepEqual(await service.resolveCheckpointIdentity(), firstIdentity);
  assert.equal((await service.rerank(request))[0].text, "two");
  assert.equal(scores, 2); assert.equal(closes, 1);
});

test("reranker revision changes cannot obtain new calls from the original exhausted budget", async () => {
  let revision = "v1", ledger, data = {}, calls = 0;
  const create = () => createRerankerService({ enabled: true, model: "/model", runner: "/runner",
    readLocalModelRevision: async () => revision,
    execute: async () => { calls++; return { stdout: '{"scores":[1,0]}' }; } });
  const context = () => ({ radarBusinessTaskId: "task", checkpointData: structuredClone(data),
    checkpoint: async patch => { data = { ...data, ...structuredClone(patch) }; return { ok: true }; },
    modelCallBudget: createModelCallBudgetService({ taskId: "task", attemptId: "attempt", checkpoint: ledger,
      policy: { maxCalls: 1, maxTokens: 10000, maxDurationMs: 60000 },
      saveCheckpoint: async next => { ledger = structuredClone(next); return { ok: true }; } }) });
  await create().rerank({ ...request, context: context() });
  await create().rerank({ ...request, context: context() });
  assert.equal(calls, 1);
  revision = "v2";
  await assert.rejects(create().rerank({ ...request, context: context() }), { code: "MODEL_BUDGET_EXHAUSTED" });
  assert.equal(calls, 1);
});

test("reranker changed or unavailable revision never saves scores or disguises a successful fallback", async () => {
  let revision = "v1", missing = false;
  const service = createRerankerService({ enabled: true, model: "/model", runner: "/runner",
    readLocalModelRevision: async () => { if (missing) throw new Error("missing model"); return revision; },
    execute: async () => { revision = "v2"; return { stdout: '{"scores":[1,0]}' }; } });
  await assert.rejects(service.rerank({ ...request, context: { radarBusinessTaskId: "task", checkpointData: {},
    checkpoint: () => assert.fail("changed scores must not be checkpointed") } }), { code: "LOCAL_MODEL_REVISION_CHANGED" });
  assert.equal(service.cacheStats().size, 0);
  missing = true;
  await assert.rejects(service.rerank(request), { code: "LOCAL_MODEL_REVISION_UNAVAILABLE" });
});

test("reranker remote model identity includes runner revision and preserves context cancellation", async () => {
  const controller = new AbortController();
  const service = createRerankerService({ enabled: true, model: "org/model", runner: "/runner",
    readLocalModelRevision: async (roots, { signal }) => {
      assert.deepEqual(roots, ["/runner"]); assert.equal(signal, controller.signal); return "runner-v1";
    }, execute: () => assert.fail("cancelled execution must not launch") });
  assert.equal((await service.resolveCheckpointIdentity({ signal: controller.signal })).revision, "runner-v1");
  controller.abort(new Error("cancelled"));
  await assert.rejects(service.rerank({ ...request, context: { signal: controller.signal } }), /cancelled/);
});

test("relative local reranker models enter content identity and cannot become remote after deletion", async () => {
  let detected = "/runtime/models/reranker", revision = "v1", calls = 0;
  const reader = async roots => {
    assert.deepEqual(roots, ["/runtime/models/reranker", "/runner"]);
    return revision;
  };
  reader.resolveModelPath = async model => { assert.equal(model, "models/reranker"); return detected; };
  const service = createRerankerService({ enabled: true, model: "models/reranker", runner: "/runner",
    readLocalModelRevision: reader, execute: async () => { calls++; return { stdout: '{"scores":[1,0]}' }; } });
  const original = await service.resolveCheckpointIdentity();
  await service.rerank(request);
  revision = "v2";
  assert.notDeepEqual(await service.resolveCheckpointIdentity(), original);
  await service.rerank(request);
  assert.equal(calls, 2);
  detected = null;
  await assert.rejects(service.rerank(request), /Previously local/);
  assert.equal(calls, 2);
});
