"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRagStageRunner, validateRagRows } = require("../rag/rag-stage-checkpoint.js");

function fixture() {
  let data = {}, index = "one", model = "one", calls = 0, writes = 0;
  const material = { companyName: "A", sourceIds: ["s"] };
  const context = () => ({ jobId: "task", checkpointData: structuredClone(data), checkpoint: async patch => {
    writes++; data = { ...data, ...structuredClone(patch) }; return { ok: true };
  } });
  const runner = (ctx = context()) => createRagStageRunner({ context: ctx, material,
    embeddingProvider: { resolveCheckpointIdentity: () => ({ model }) },
    vectorStore: { isEnabled: () => true, search() {}, readIndexRevision: async () => index } });
  const request = (extra = {}) => ({ key: "db", database: true, input: { queries: ["a"] }, validate: validateRagRows,
    run: async () => { calls++; return [{ content: "evidence" }]; }, ...extra });
  return { runner, context, request, material, setIndex: value => { index = value; }, setModel: value => { model = value; },
    data: () => data, calls: () => calls, writes: () => writes };
}

test("RAG stages restore across contexts and invalidate only their own dependencies", async () => {
  const f = fixture();
  await f.runner()(f.request());
  await f.runner()(f.request());
  assert.equal(f.calls(), 1);
  await f.runner()(f.request({ key: "local", database: false }));
  f.setIndex("two");
  await f.runner()(f.request({ key: "local", database: false }));
  assert.equal(f.calls(), 2);
  await f.runner()(f.request());
  assert.equal(f.calls(), 3);
  f.setModel("two");
  await f.runner()(f.request({ key: "local", database: false }));
  assert.equal(f.calls(), 4);
});

test("changed index, degradation and failed persistence retain results without reusable checkpoints", async () => {
  for (const failure of ["changed", "degraded", "save"]) {
    const f = fixture(), context = f.context();
    if (failure === "save") context.checkpoint = async () => ({ ok: false, error: "offline" });
    const value = await f.runner(context)(f.request({ run: async state => {
      if (failure === "changed") f.setIndex("two");
      if (failure === "degraded") state.incomplete = true;
      return [{ content: "retained" }];
    } }));
    assert.deepEqual(value, [{ content: "retained" }]);
    assert.deepEqual(f.data(), {});
    assert.equal(f.material.modelCheckpointWarnings[0].code, "RAG_CHECKPOINT_UNCONFIRMED");
  }
});

test("RAG rejects corrupt restored artifacts and unavailable version never becomes zero", async () => {
  const f = fixture();
  await f.runner()(f.request());
  Object.values(f.data())[0].artifactsByStage.result.result.value[0].content = "corrupted";
  await assert.rejects(f.runner()(f.request()), { code: "RAG_CHECKPOINT_RECOVERY_UNCONFIRMED" });
  assert.equal(f.calls(), 1);
  assert.equal(f.material.modelCheckpointWarnings[0].code, "RAG_CHECKPOINT_INVALID");
  f.setIndex(null);
  await f.runner()(f.request());
  assert.equal(f.calls(), 2);
  assert.equal(f.writes(), 1);
});

test("RAG cancellation after work does not checkpoint late output", async () => {
  const f = fixture(), controller = new AbortController();
  await assert.rejects(f.runner({ ...f.context(), signal: controller.signal })(f.request({ run: async () => {
    controller.abort(new Error("cancelled")); return [{ content: "late" }];
  } })), /cancelled/);
  assert.equal(f.writes(), 0);
});

test("coarse RAG stage replay preserves warnings from its completed model calls", async () => {
  const f = fixture();
  await f.runner()(f.request({ run: async () => {
    f.material.modelCheckpointWarnings.push({ code: "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED", error: "offline" });
    return [{ content: "evidence" }];
  } }));
  f.material.modelCheckpointWarnings = [];
  await f.runner()(f.request({ run: () => assert.fail("must restore") }));
  assert.equal(f.material.modelCheckpointWarnings[0].code, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED");
});
