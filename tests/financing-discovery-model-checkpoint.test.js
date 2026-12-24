"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createFinancingCandidateDiscoveryService } = require("../radar-company/financing-candidate-discovery-service.js");
const { runFinancingDiscoveryModel } = require("../radar-company/financing-discovery-model-checkpoint.js");
function fixture() {
  const records = new Map();
  let writes = 0, acknowledged = true;
  const store = {
    find: async key => records.has(key) ? { ok: true, found: true, ...structuredClone(records.get(key)) } : { ok: true, found: false },
    write: async (value, { requestKey }) => {
      writes++;
      if (!acknowledged) return { ok: false, error: "storage unavailable" };
      const text = stableSerialize(value);
      const reference = { kind: "task-artifact-v1", taskId: "task", bytes: Buffer.byteLength(text), digest: createHash("sha256").update(text).digest("hex") };
      records.set(requestKey, { value: structuredClone(value), reference });
      return { ok: true, reference };
    }
  };
  return { store, writes: () => writes, rejectWrites: () => { acknowledged = false; } };
}
const config = { extractionApiKey: "test", extractionBaseUrl: "https://model.example/messages", extractionModel: "model", aiSemanticNormalizationMaxAttempts: 1 };
const candidate = { companyName: "星河智能", sourceTitle: "星河智能完成融资", sourceText: "星河智能完成融资" };
function service(calls, overrides = {}) {
  return createFinancingCandidateDiscoveryService({ sourceDir: "/unused", appendAuditEvent: async () => {},
    fetch: async () => {
      calls.push("http");
      return { ok: true, json: async () => ({ usage: { total_tokens: 10 }, content: [{ type: "text", text: JSON.stringify({
        financingSubjectConfirmed: true, companyName: "星河智能", companyNameEvidenceQuote: candidate.sourceText, confidence: 0.99
      }) }] }) };
    }, ...overrides });
}
test("candidate output loss reuses paid semantic response under the original exhausted quota", async () => {
  const f = fixture(), calls = [];
  let ledger;
  const budgetOptions = { taskId: "task", attemptId: "first", now: () => 100,
    policy: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 10000 },
    saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } };
  const context = () => ({ radarBusinessTaskId: "task", modelArtifactStore: f.store,
    modelCallBudget: createModelCallBudgetService({ ...budgetOptions, checkpoint: ledger, attemptId: "replacement" }) });
  const first = await service(calls).normalizePendingCandidateSemantics(candidate, config, context());
  assert.equal(first.semanticNormalization.status, "confirmed");
  const charged = structuredClone(ledger);
  // No candidate release/write occurred; only the model budget and owned result survive.
  const resumed = await service(calls).normalizePendingCandidateSemantics(candidate, { ...config, extractionApiKey: "rotated" }, context());
  assert.equal(resumed.semanticNormalization.status, "confirmed");
  assert.deepEqual(calls, ["http"]);
  assert.deepEqual(ledger, charged);
  assert.equal(f.writes(), 1);
  const changed = await service(calls).normalizePendingCandidateSemantics({ ...candidate, sourceText: "新增来源证据" }, config, context());
  assert.equal(changed.semanticNormalization.status, "pending");
  assert.deepEqual(calls, ["http"], "changed input must not regain the original quota");
});
test("save or audit failure preserves valid semantic output with visible warnings", async () => {
  for (const failure of ["save", "audit"]) {
    const f = fixture(); if (failure === "save") f.rejectWrites();
    const calls = [];
    const context = { radarBusinessTaskId: "task", modelArtifactStore: f.store,
      modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) } };
    const instance = service(calls, failure === "audit" ? { appendAuditEvent: async () => { throw new Error("audit offline"); } } : {});
    const result = await instance.normalizePendingCandidateSemantics(candidate, config, context);
    assert.equal(result.semanticNormalization.status, "confirmed");
    assert.equal(calls.length, 1);
    assert(result.semanticNormalization.modelCallWarnings.some(warning => warning.code === (failure === "save"
      ? "FINANCING_MODEL_CHECKPOINT_UNCONFIRMED" : "FINANCING_SEMANTIC_AUDIT_UNCONFIRMED")));
    assert(context.modelCallWarnings.length > 0);
  }
});
test("raw scan response replays before downstream processing and invalidates endpoint changes", async () => {
  const f = fixture(); let calls = 0;
  const options = { context: { radarBusinessTaskId: "task", modelArtifactStore: f.store, modelCallBudget: {} },
    config, maxTokens: 4200, prompt: "evidence", operation: "financing_candidate_extraction",
    run: async () => { calls++; return "[]"; } };
  assert.equal(await runFinancingDiscoveryModel(options), "[]");
  assert.equal(await runFinancingDiscoveryModel({ ...options, context: { ...options.context } }), "[]");
  assert.equal(calls, 1);
  await runFinancingDiscoveryModel({ ...options, config: { ...config, extractionBaseUrl: "https://other.example/messages" } });
  assert.equal(calls, 2);
});
test("uncertain artifact lookup cannot authorize another paid request", async () => {
  const context = { radarBusinessTaskId: "task", modelCallBudget: {}, modelArtifactStore: {
    find: async () => ({ ok: false, error: "lease lost" }), write: async () => assert.fail("no write")
  } };
  await assert.rejects(runFinancingDiscoveryModel({ context, config, maxTokens: 100, prompt: "input",
    operation: "financing_candidate_extraction", run: async () => assert.fail("no model call") }), /lease lost/);
});

test("malformed extraction output is not checkpointed as a normal empty scan", async () => {
  const f = fixture();
  await assert.rejects(runFinancingDiscoveryModel({ context: { radarBusinessTaskId: "task", modelCallBudget: {}, modelArtifactStore: f.store },
    config, maxTokens: 4200, prompt: "evidence", operation: "financing_candidate_extraction", run: async () => "{}" }));
  assert.equal(f.writes(), 0);
});
