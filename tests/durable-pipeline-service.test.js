"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { createDurablePipelineService } = require("../shared/durable-pipeline-service.js");
const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");

function options(store, steps, extra = {}) {
  return { store, steps, namespace: "test", ownerId: "company", inputRevision: "input", modelRevision: "model", ...extra };
}

test("durable pipeline retains generated content and resumes only failed downstream steps", async () => {
  const store = createDurablePipelineStore();
  let generations = 0;
  let audits = 0;
  const config = options(store, [
    { name: "draft", usesModel: true, run: async () => { generations += 1; return { text: "visible draft" }; } },
    { name: "audit", run: async () => { audits += 1; if (audits === 1) throw new Error("audit offline"); return { passed: true }; } }
  ]);
  const first = await createDurablePipelineService(config).run();
  assert.equal(first.ok, false);
  assert.equal(first.checkpoint.artifactsByStage.draft.text, "visible draft");
  const second = await createDurablePipelineService(config).run();
  assert.equal(second.ok, true);
  assert.equal(generations, 1);
  assert.equal(audits, 2);
  assert.equal((await createDurablePipelineService(config).run()).ok, true);
  assert.equal(audits, 2);
});

test("durable pipeline stage version changes invalidate only the affected suffix", async () => {
  const store = createDurablePipelineStore();
  let generations = 0;
  let classifications = 0;
  const stages = (version) => [
    { name: "draft", run: async () => { generations += 1; return { text: "body" }; } },
    { name: "classify", version, run: async () => { classifications += 1; return { category: "AI" }; } }
  ];
  await createDurablePipelineService(options(store, stages("1"))).run();
  await createDurablePipelineService(options(store, stages("2"))).run();
  assert.equal(generations, 1);
  assert.equal(classifications, 2);
});

test("durable pipeline blocks concurrent execution and late commits after lease loss", async () => {
  const store = createDurablePipelineStore();
  let release;
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  let writes = 0;
  const config = options(store, [
    { name: "draft", run: async () => { started(); await gate; return { text: "draft" }; } },
    { name: "commit", run: async () => { writes += 1; return {}; } }
  ]);
  const runner = createDurablePipelineService(config);
  const first = runner.run();
  await ready;
  const second = await createDurablePipelineService(config).run();
  assert.equal(second.code, "conflict");
  store.records.get(runner.taskId).leaseId = "new-owner";
  release();
  assert.equal((await first).code, "conflict");
  assert.equal(writes, 0);
});

test("durable pipeline stops at its persistent retry budget", async () => {
  const store = createDurablePipelineStore();
  let calls = 0;
  const config = options(store, [{ name: "generate", run: async () => { calls += 1; throw new Error("unavailable"); } }]);
  await createDurablePipelineService(config).run();
  await createDurablePipelineService(config).run();
  assert.equal((await createDurablePipelineService(config).run()).code, "retry_budget_exhausted");
  assert.equal(calls, 2);
});

test("durable pipeline reuses a transaction result when the stage checkpoint write failed", async () => {
  const store = createDurablePipelineStore();
  const write = store.writePipelineCheckpoint;
  let crashed = false;
  store.writePipelineCheckpoint = async (id, data, meta) => {
    if (data.stage === "publish" && !crashed) {
      crashed = true;
      throw new Error("connection lost after commit");
    }
    return write(id, data, meta);
  };
  let commits = 0;
  const config = options(store, [{ name: "publish", run: async ({ taskId }) => {
    commits += 1;
    const response = { companyId: "published" };
    store.records.get(taskId).data.effectResults = { publish: response };
    return response;
  } }]);
  assert.equal((await createDurablePipelineService(config).run()).ok, false);
  const resumed = await createDurablePipelineService(config).run();
  assert.equal(resumed.ok, true);
  assert.equal(resumed.artifacts.publish.companyId, "published");
  assert.equal(commits, 1);
});

test("explicit manual retry resumes retained content after automatic attempts are exhausted", async () => {
  const store = createDurablePipelineStore();
  let generation = 0;
  let fail = true;
  const config = options(store, [
    { name: "draft", run: async () => { generation += 1; return { text: "retained" }; } },
    { name: "review", run: async () => { if (fail) throw new Error("review unavailable"); return {}; } }
  ]);
  await createDurablePipelineService(config).run();
  await createDurablePipelineService(config).run();
  assert.equal((await createDurablePipelineService(config).run()).code, "retry_budget_exhausted");
  fail = false;
  assert.equal((await createDurablePipelineService(config).run({ manualRetry: true })).ok, true);
  assert.equal(generation, 1);
});
