"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createFinancingCandidateNameCorrectionAiService } = require("../radar-company/financing-candidate-name-correction-ai-service.js");
function fixture(response) {
  const records = new Map();
  let ledger, calls = 0, save = true, lookup = true, usageAvailable = true;
  const config = { model: "fixture", provider: "deepseek", baseUrl: "https://model.test/v1", apiKey: "key" };
  const store = {
    find: async key => !lookup ? { ok: false, error: "lease lost" }
      : records.has(key) ? { ok: true, found: true, ...structuredClone(records.get(key)) } : { ok: true, found: false },
    write: async (value, { requestKey }) => {
      if (!save) return { ok: false, error: "storage unavailable" };
      const text = stableSerialize(value);
      const reference = { kind: "task-artifact-v1", taskId: "task", digest: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text) };
      records.set(requestKey, { value: structuredClone(value), reference });
      return { ok: true, reference };
    }
  };
  const context = () => ({ radarBusinessTaskId: "task", modelArtifactStore: store,
    modelCallBudget: createModelCallBudgetService({ taskId: "task", attemptId: "attempt", checkpoint: ledger,
      policy: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 10000 }, now: () => 100,
      saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }) });
  const model = createStructuredJsonModelService({ getModelConfig: () => config,
    signalWithTimeout: signal => ({ signal, clear() {} }), readRuntimeEnv: () => "", recordUsage: async () => { if (!usageAvailable) throw new Error("usage offline"); },
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ usage: { total_tokens: 20 }, choices: [{ message: {
      content: JSON.stringify(response || { decision: "correct", canonicalName: "眺月科技", confidence: 0.99,
        evidence: [{ field: "sourceTitle", quote: "眺月科技已经完成天使轮融资" }] })
    } }] }) }; }
  });
  return { model, config, context, calls: () => calls, ledger: () => ledger,
    rejectUsage: () => { usageAvailable = false; }, rejectSave: () => { save = false; }, rejectLookup: () => { lookup = false; } };
}
const candidate = { companyName: "眺月科技已经", sourceTitle: "眺月科技已经完成天使轮融资" };
test("name correction reuses the same paid result after domain write loss without requiring an API key", async () => {
  const f = fixture();
  const service = () => createFinancingCandidateNameCorrectionAiService({ structuredModelService: f.model });
  assert.equal((await service().correctCandidateName(candidate, f.context())).canonicalName, "眺月科技");
  const charged = structuredClone(f.ledger());
  f.config.apiKey = "";
  assert.equal((await service().correctCandidateName(candidate, f.context())).canonicalName, "眺月科技");
  assert.equal(f.calls(), 1);
  assert.deepEqual(f.ledger(), charged);
  f.config.apiKey = "key";
  f.config.baseUrl = "https://changed.test/v1";
  assert.equal((await service().correctCandidateName(candidate, f.context())).ok, false);
  assert.equal(f.calls(), 1, "endpoint change must not grant another call");
});
test("unconfirmed result save preserves grounded name decision and caller warning", async () => {
  const f = fixture(); f.rejectSave(); const context = f.context();
  const result = await createFinancingCandidateNameCorrectionAiService({ structuredModelService: f.model }).correctCandidateName(candidate, context);
  assert.equal(result.ok, true);
  assert.equal(result.canonicalName, "眺月科技");
  assert.equal(result.modelCallWarnings[0].code, "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED");
  assert.equal(context.modelCallWarnings[0].code, "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED");
  assert.equal(f.calls(), 1);
});
test("uncertain binding lookup refuses HTTP instead of regenerating", async () => {
  const f = fixture(); f.rejectLookup();
  const result = await f.model.generateJson({ operation: "fixture", prompt: "input", checkpointVersion: "fixture-v1" }, f.context());
  assert.equal(result.ok, false);
  assert.match(result.error, /lease lost/);
  assert.equal(f.calls(), 0);
});
test("request generation parameters invalidate a saved result without resetting the budget", async () => {
  for (const change of [{ temperature: 0.5 }, { maxTokens: 100 }, { thinking: "enabled" }, { checkpointVersion: "v2" }]) {
    const f = fixture(); const request = { operation: "fixture", prompt: "input", checkpointVersion: "v1" };
    assert.equal((await f.model.generateJson(request, f.context())).ok, true);
    assert.equal((await f.model.generateJson({ ...request, ...change }, f.context())).ok, false);
    assert.equal(f.calls(), 1);
  }
});

test("successful response warnings are stored and replayed without recording usage again", async () => {
  const f = fixture(); f.rejectUsage();
  const request = { operation: "fixture", prompt: "input", checkpointVersion: "v1" };
  const first = await f.model.generateJson(request, f.context());
  const restored = await f.model.generateJson(request, f.context());
  assert.equal(first.ok, true);
  assert.deepEqual(restored.modelCallWarnings, first.modelCallWarnings);
  assert.equal(restored.modelCallWarnings[0].code, "MODEL_USAGE_RECORD_FAILED");
  assert.equal(f.calls(), 1);
});

test("persistent non-radar jobs restore independent structured responses", async () => {
  const checkpointData = {};
  let calls = 0;
  const context = {
    jobId: "weekly-report-1",
    checkpointData,
    checkpoint: async patch => {
      Object.assign(checkpointData, structuredClone(patch));
      return { ok: true };
    }
  };
  const model = createStructuredJsonModelService({
    getModelConfig: () => ({ model: "fixture", provider: "deepseek", baseUrl: "https://model.test/v1", apiKey: "key" }),
    signalWithTimeout: signal => ({ signal, clear() {} }),
    readRuntimeEnv: () => "",
    recordUsage: async () => {},
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ call: calls }) } }] }) };
    }
  });
  const firstRequest = { operation: "weekly_audit", prompt: "first report", checkpointVersion: "audit-v1" };
  const secondRequest = { operation: "weekly_audit", prompt: "repaired report", checkpointVersion: "audit-v1" };

  assert.equal((await model.generateJson(firstRequest, context)).value.call, 1);
  assert.equal((await model.generateJson(secondRequest, context)).value.call, 2);
  assert.equal((await model.generateJson(firstRequest, context)).value.call, 1);
  assert.equal((await model.generateJson(secondRequest, context)).value.call, 2);
  assert.equal(calls, 2);
  assert.equal(Object.keys(checkpointData).filter(key => key.startsWith("structuredJson_")).length, 2);
});


const { createFinancingCandidateSemanticNormalizationAiService } = require("../radar-company/financing-candidate-semantic-normalization-ai-service.js");
const { createFinancingCandidateDiscoveryService } = require("../radar-company/financing-candidate-discovery-service.js");
const semanticCandidate = { id: "candidate", companyName: "星河智能", sourceTitle: "星河智能完成融资", sourceText: "星河智能完成融资" };
function semanticWorkerPath(f) {
  const ai = createFinancingCandidateSemanticNormalizationAiService({ structuredModelService: f.model });
  return createFinancingCandidateDiscoveryService({ sourceDir: "/unused", deferSemanticNormalization: true,
    isSemanticModelConfigured: () => true,
    callSemanticModel: async (candidate, config, context) => {
      const result = await ai.normalizeCandidate(candidate, { ...context, timeoutMs: config.timeoutMs });
      if (!result.ok) throw new Error(String(result.error));
      return result.value;
    }
  });
}
const semanticResponse = { financingSubjectConfirmed: true, companyName: "星河智能",
  companyNameEvidenceQuote: "星河智能完成融资", confidence: 0.99 };

test("worker-injected semantic model restores paid output after candidate write loss", async () => {
  const f = fixture(semanticResponse);
  const config = { aiSemanticNormalizationMaxAttempts: 1 };
  const first = await semanticWorkerPath(f).normalizePendingCandidateSemantics(semanticCandidate, config, f.context());
  assert.equal(first.semanticNormalization.status, "confirmed");
  const charged = structuredClone(f.ledger()); f.config.apiKey = "";
  const restored = await semanticWorkerPath(f).normalizePendingCandidateSemantics(semanticCandidate, config, f.context());
  assert.equal(restored.semanticNormalization.status, "confirmed");
  assert.equal(f.calls(), 1); assert.deepEqual(f.ledger(), charged);
  f.config.apiKey = "key";
  const changed = await semanticWorkerPath(f).normalizePendingCandidateSemantics({ ...semanticCandidate, sourceText: "新证据" }, config, f.context());
  assert.equal(changed.semanticNormalization.status, "pending"); assert.equal(f.calls(), 1);
});

test("worker-injected semantic checkpoint failures preserve output warnings and refuse uncertain lookup", async () => {
  const f = fixture(semanticResponse); f.rejectSave();
  const result = await semanticWorkerPath(f).normalizePendingCandidateSemantics(semanticCandidate, {}, f.context());
  assert.equal(result.semanticNormalization.status, "confirmed");
  assert(result.semanticNormalization.modelCallWarnings.some(warning => warning.code === "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED"));
  const blocked = fixture(semanticResponse); blocked.rejectLookup();
  const pending = await semanticWorkerPath(blocked).normalizePendingCandidateSemantics(semanticCandidate, {}, blocked.context());
  assert.equal(pending.semanticNormalization.status, "pending"); assert.equal(blocked.calls(), 0);
});
