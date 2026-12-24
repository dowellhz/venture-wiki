"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createModelArtifactCheckpoint } = require("../ai/model-artifact-checkpoint.js");
function fixture() {
  let data = {}, content, writes = 0, binding;
  const context = () => ({ checkpointData: structuredClone(data), checkpoint: async patch => {
    data = { ...data, ...structuredClone(patch) }; return { ok: true };
  }, modelArtifactStore: {
    write: async (value, options) => { binding = options?.requestKey; content = structuredClone(value); writes++; const text = stableSerialize(value);
      return { ok: true, reference: { kind: "task-artifact-v1", taskId: "task", bytes: Buffer.byteLength(text), digest: createHash("sha256").update(text).digest("hex") } };
    }, read: async () => ({ ok: true, value: content }),
    find: async key => {
      if (!binding || key !== binding) return { ok: true, found: false };
      const text = stableSerialize(content);
      return { ok: true, found: true, value: content, reference: { kind: "task-artifact-v1", taskId: "task", bytes: Buffer.byteLength(text), digest: createHash("sha256").update(text).digest("hex") } };
    }
  } });
  const create = (ctx = context()) => createModelArtifactCheckpoint({ taskId: "task", context: ctx, config: { model: "m" }, messages: ["input"],
    namespace: "result", stage: "response", artifactKey: "result", designVersion: "fixture-v1", requireConfirmation: true,
    validate: value => { if (typeof value?.text !== "string") throw new Error("invalid result"); } });
  return { context, create, writes: () => writes, data: () => data, corrupt: () => { content.text = "changed"; } };
}
test("large model results store only a reference and recover across checkpoint instances", async () => {
  const f = fixture(), value = { text: "大产物".repeat(40000) };
  await f.create().save(value);
  assert.equal(f.writes(), 1);
  assert(Buffer.byteLength(JSON.stringify(f.data())) < 2000);
  assert.deepEqual(await f.create().restore(), value);
  f.corrupt(); await assert.rejects(f.create().restore(), /integrity/);
});
test("small and legacy inline model results require no external store", async () => {
  const f = fixture(), context = f.context(); delete context.modelArtifactStore;
  await f.create(context).save({ text: "small" });
  assert.equal(f.writes(), 0);
  assert.deepEqual(await f.create().restore(), { text: "small" });
});
test("failed artifact or manifest writes cannot advertise successful recovery", async () => {
  const f = fixture(), value = { text: "x".repeat(300000) }, context = f.context();
  context.modelArtifactStore.write = async () => ({ ok: false, error: "capacity exhausted" });
  await assert.rejects(f.create(context).save(value), /capacity/);
  assert.deepEqual(f.data(), {});
  const next = f.context(); next.checkpoint = async () => ({ ok: false, error: "manifest offline" });
  await assert.rejects(f.create(next).save(value), /manifest offline/);
  assert.deepEqual(f.data(), {});
});

test("missing external content or an expired owner is not treated as a restored result", async () => {
  const f = fixture(); await f.create().save({ text: "x".repeat(300000) });
  const context = f.context(); context.modelArtifactStore.read = async () => ({ ok: false, error: "lease lost" });
  await assert.rejects(f.create(context).restore(), /lease lost/);
  const missing = f.context(); delete missing.modelArtifactStore;
  await assert.rejects(f.create(missing).restore(), /reader unavailable/);
});

test("cancellation after artifact persistence cannot publish a late manifest", async () => {
  const f = fixture(), context = f.context(), controller = new AbortController();
  context.signal = controller.signal;
  const write = context.modelArtifactStore.write;
  context.modelArtifactStore.write = async value => { const result = await write(value); controller.abort(new Error("cancelled")); return result; };
  await assert.rejects(f.create(context).save({ text: "x".repeat(300000) }), /cancelled/);
  assert.equal(f.writes(), 1);
  assert.deepEqual(f.data(), {});
});


test("persisted artifact recovers without a manifest and repairs its reference without regeneration", async () => {
  const f = fixture(), value = { text: "large".repeat(70000) }, context = f.context();
  context.checkpoint = async () => ({ ok: false, error: "manifest failed" });
  await assert.rejects(f.create(context).save(value), /manifest failed/);
  assert.deepEqual(f.data(), {});
  assert.deepEqual(await f.create().restore(), value);
  assert.equal(f.writes(), 1);
  assert.equal(f.data().result.artifactsByStage.response.result.artifactStorage, "task-artifact-v1");
});

test("manifest repair failure retains the recovered artifact and reports uncertainty", async () => {
  const f = fixture(), value = { text: "x".repeat(300000) }, context = f.context();
  context.checkpoint = async () => ({ ok: false, error: "offline" });
  await assert.rejects(f.create(context).save(value), /offline/);
  assert.deepEqual(await f.create(context).restore(), value);
  assert.equal(context.modelCallWarnings[0].code, "MODEL_ARTIFACT_MANIFEST_UNCONFIRMED");
});


test("owned bindings persist small responses without a separate job manifest", async () => {
  const f = fixture();
  const context = f.context(); delete context.checkpoint;
  const value = { text: "small durable response" };
  await f.create(context).save(value);
  assert.equal(f.writes(), 1);
  assert.deepEqual(f.data(), {});
  const restarted = f.context(); delete restarted.checkpoint;
  assert.deepEqual(await f.create(restarted).restore(), value);
  const find = restarted.modelArtifactStore.find;
  restarted.modelArtifactStore.find = async key => ({ ...await find(key), value: { text: "tampered" } });
  await assert.rejects(f.create(restarted).restore(), /integrity/);
});

test("late checkpoint save bypasses the cancelled manifest and retains a reusable immutable binding", async () => {
  const f = fixture(), context = f.context(), controller = new AbortController();
  const late = [];
  context.signal = controller.signal;
  context.lateModelArtifactStore = { write: async (value, options) => {
    late.push({ value, options }); return { ok: true, retained: true };
  } };
  const checkpoint = f.create(context);
  controller.abort(new Error("lease lost"));
  await checkpoint.saveLate({ text: "late reusable text" }, {
    reservationId: "reservation", requestRevision: "b".repeat(64), payload: { usage: { total_tokens: 9 } }
  });
  assert.deepEqual(f.data(), {});
  assert.equal(late.length, 1);
  assert.deepEqual(late[0].value, { text: "late reusable text" });
  assert.equal(late[0].options.artifactKind, "model-checkpoint-response");
  assert.equal(late[0].options.reservationId, "reservation");
  assert.equal(late[0].options.budgetRequestRevision, "b".repeat(64));
  assert.deepEqual(late[0].options.metadata.usage, { total_tokens: 9 });
});

test("late checkpoint save preserves transient store failure metadata for bounded retry", async () => {
  const f = fixture(), context = f.context();
  context.lateModelArtifactStore = { write: async () => ({
    ok: false,
    error: "database unavailable",
    code: "RADAR_LATE_ARTIFACT_UNAVAILABLE",
    retryable: true
  }) };
  await assert.rejects(f.create(context).saveLate({ text: "late" }, {
    reservationId: "reservation", requestRevision: "b".repeat(64), payload: { usage: {} }
  }), error => error.code === "RADAR_LATE_ARTIFACT_UNAVAILABLE" && error.retryable === true);
});
