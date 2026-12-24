"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { assemblePostgresWikiStoreApi } = require("../storage/postgres/wiki-store/postgres-wiki-store-api-assembler.js");
const { createServerRadarModelBudgetRuntime } = require("../server/server-radar-model-budget-runtime.js");

test("assembled Wiki Store passes artifact access through runtime with original immutable execution identity", async () => {
  const calls = [];
  const original = { taskId: "task", candidateKey: "candidate", jobId: "job", leaseId: "lease" };
  const radarStore = {
    readRadarModelBudget: async () => ({ ok: true, checkpoint: { version: 1, taskId: "task", startedAt: Date.now(), calls: [],
      requestOutputTokenLimit: 64, limits: { maxCalls: 1, maxTokens: 1000, maxDurationMs: 60000 } }, revision: 1 }),
    writeRadarModelBudget: async () => ({ ok: true, revision: 2 }),
    findRadarModelArtifact: async (identity, requestKey) => { calls.push({ identity, requestKey }); return { ok: true, found: false }; },
    readRadarModelArtifact: async (identity, ref) => { calls.push({ identity, ref }); return { ok: true, value: "artifact" }; },
    writeRadarModelArtifact: async (identity, value) => { calls.push({ identity, value }); return { ok: true, reference: "ref" }; }
  };
  const group = new Proxy({}, { get: () => async () => {} });
  const api = assemblePostgresWikiStoreApi(new Proxy({ radarStore, query: async () => assert.fail("unexpected SQL"), withClient: async () => assert.fail("unexpected client"), isEnabled: () => true }, { get: (target, key) => target[key] || group }));
  const executionLease = { jobId: "job", leaseId: "lease" };
  const prepared = await createServerRadarModelBudgetRuntime(api).prepare({ origin: "financing_radar", radarTask: {
    version: 1, taskId: "task", candidateKey: "candidate", attemptId: "job"
  } }, { jobId: "job", executionLease });
  assert.equal(prepared.ok, true, prepared.error);
  executionLease.leaseId = "changed";
  assert.deepEqual(await prepared.context.modelArtifactStore.write({ text: "large" }), { ok: true, reference: "ref" });
  assert.deepEqual(await prepared.context.modelArtifactStore.read("ref"), { ok: true, value: "artifact" });
  assert.deepEqual(await prepared.context.modelArtifactStore.find("key"), { ok: true, found: false });
  assert.deepEqual(calls.map(call => call.identity), [original, original, original]);
  assert(Object.isFrozen(calls[0].identity));
});

test("assembled Wiki Store exposes manual evidence source retry retention operations", () => {
  const preview = async () => ({ ok: true, eligible: 0 });
  const cleanup = async () => ({ ok: true, retired: 0 });
  const radarStore = {
    readManualEvidenceSourceRetryRetentionPreview: preview,
    runManualEvidenceSourceRetryRetention: cleanup
  };
  const group = new Proxy({}, { get: () => async () => {} });
  const api = assemblePostgresWikiStoreApi(new Proxy({
    radarStore,
    query: async () => assert.fail("unexpected SQL"),
    withClient: async () => assert.fail("unexpected client"),
    isEnabled: () => true
  }, { get: (target, key) => target[key] || group }));

  assert.equal(api.readManualEvidenceSourceRetryRetentionPreview, preview);
  assert.equal(api.runManualEvidenceSourceRetryRetention, cleanup);
});
