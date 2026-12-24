"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createModelResultCheckpoint } = require("../ai/model-execution-public.js");

test("model artifact checkpoint isolates task, prompt, provider and design but permits key rotation", async () => {
  let saved = {};
  const context = () => ({ modelCallBudget: {}, radarBusinessTaskId: "task", checkpointData: structuredClone(saved),
    checkpoint: async patch => { saved = structuredClone(patch); return { ok: true }; } });
  const options = { namespace: "names", stage: "done", artifactKey: "names", designVersion: "v1",
    config: { model: "m", provider: "p", baseUrl: "https://model.test", apiKey: "old" },
    messages: [{ role: "system", content: "prompt" }, { role: "user", content: "evidence" }],
    validate: value => assert.ok(Array.isArray(value)) };
  await createModelResultCheckpoint({ ...options, context: context() }).save([]);
  assert.deepEqual(createModelResultCheckpoint({ ...options, context: context(), config: { ...options.config, apiKey: "new" } }).restore(), []);
  for (const change of [ { designVersion: "v2" }, { config: { ...options.config, provider: "other" } },
    { messages: [{ role: "user", content: "other evidence" }] }, { context: { ...context(), radarBusinessTaskId: "other" } } ]) {
    assert.equal(createModelResultCheckpoint({ ...options, context: context(), ...change }).restore(), null);
  }
  const active = createModelResultCheckpoint({ ...options, context: { ...context(), checkpoint: async () => ({ ok: false }) } });
  await assert.rejects(active.save(["unconfirmed"]));
  assert.deepEqual(active.restore(), []);
});

test("additional stage inputs invalidate results even when model messages remain identical", async () => {
  let saved = {};
  const context = () => ({ modelCallBudget: {}, radarBusinessTaskId: "task", checkpointData: structuredClone(saved),
    checkpoint: async patch => { saved = structuredClone(patch); return { ok: true }; } });
  const options = { namespace: "classification", stage: "done", artifactKey: "result", designVersion: "v1",
    config: { model: "m" }, messages: [{ role: "user", content: "unchanged selected categories" }],
    validate: value => assert.ok(Array.isArray(value)) };
  await createModelResultCheckpoint({ ...options, context: context(), inputRevisionData: { taxonomy: "old" } }).save(["result"]);
  assert.deepEqual(createModelResultCheckpoint({ ...options, context: context(), inputRevisionData: { taxonomy: "old" } }).restore(), ["result"]);
  assert.equal(createModelResultCheckpoint({ ...options, context: context(), inputRevisionData: { taxonomy: "new" } }).restore(), null);
});

test("persistent model result collections enforce aggregate unit and byte limits", async () => {
  let saved = {};
  const context = {
    jobId: "bounded-job",
    checkpointData: saved,
    modelResultCheckpointLimits: { maxUnits: 1, maxBytes: 256 },
    checkpoint: async patch => {
      saved = { ...saved, ...structuredClone(patch) };
      context.checkpointData = saved;
      return { ok: true };
    }
  };
  const options = {
    taskId: "bounded-job",
    context,
    stage: "response",
    artifactKey: "result",
    designVersion: "v1",
    config: { model: "fixture" },
    messages: [{ role: "user", content: "input" }],
    validate: value => assert.equal(typeof value.text, "string")
  };
  await createModelResultCheckpoint({ ...options, namespace: "structuredJson_first" }).save({ text: "saved" });
  await assert.rejects(
    createModelResultCheckpoint({ ...options, namespace: "structuredJson_second" }).save({ text: "blocked" }),
    error => error.code === "MODEL_RESULT_CHECKPOINT_CAPACITY_EXCEEDED"
  );
  context.modelResultCheckpointLimits.maxUnits = 2;
  await assert.rejects(
    createModelResultCheckpoint({ ...options, namespace: "structuredJson_second" }).save({ text: "x".repeat(300) }),
    error => error.code === "MODEL_RESULT_CHECKPOINT_CAPACITY_EXCEEDED"
  );
});
