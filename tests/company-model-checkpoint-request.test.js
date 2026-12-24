"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { executeCompanyModelRequest } = require("../ai/company-model-checkpoint-request.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
function fixture({ maxCalls = 1, persist = null } = {}) {
  let ledger, saved = {}, fetches = 0;
  const request = (patch = {}) => ({ config: { model: "m", provider: "fixture", baseUrl: "https://example.test", apiKey: "old" },
    apiKey: "old", operation: "analysis", messages: [{ role: "system", content: "prompt" }, { role: "user", content: "evidence" }],
    temperature: 0.1, responseFormat: { type: "json_object" }, timeoutMs: 1000,
    appendAuditEvent: async () => {}, recordUsage: async () => {}, tracePrompt: async () => {}, traceResponse: async () => {},
    fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({ usage: { total_tokens: 10 }, value: { text: "generated" } }) }; },
    parseResponse: value => value.value,
    context: { radarBusinessTaskId: "original", modelCallOutputTokenLimit: 128,
      modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: `attempt-${fetches}`,
        policy: { maxCalls, maxTokens: 10000, maxDurationMs: 60000 }, checkpoint: ledger,
        saveCheckpoint: async next => { ledger = structuredClone(next); return { ok: true }; } }),
      checkpointData: structuredClone(saved), checkpoint: async value => {
        if (persist) return persist(value);
        saved = { ...saved, ...structuredClone(value) }; return { ok: true };
      } }, ...patch });
  return { request, ledger: () => structuredClone(ledger), saved: () => saved, fetches: () => fetches };
}
test("company model response survives a new execution with exhausted original budget and key rotation", async () => {
  const f = fixture();
  const first = await executeCompanyModelRequest(f.request(), "whole");
  const ledger = f.ledger();
  const next = f.request({ config: { model: "m", provider: "fixture", baseUrl: "https://example.test", apiKey: "rotated" }, apiKey: "rotated" });
  const restored = await executeCompanyModelRequest(next, "whole");
  assert.equal(restored.replayed, true); assert.deepEqual(restored.value, first.value);
  assert.equal(f.fetches(), 1); assert.deepEqual(f.ledger(), ledger);
  for (const patch of [{ config: { ...next.config, model: "other" } }, { temperature: 0.5 },
    { messages: [{ role: "user", content: "changed" }] }, { modelRequestUrl: () => "https://other.test" }]) {
    await assert.rejects(executeCompanyModelRequest(f.request(patch), "whole"), { code: "MODEL_BUDGET_EXHAUSTED" });
  }
  assert.equal(f.fetches(), 1);
});
test("distinct company fields retain independent bounded checkpoint slots", async () => {
  const f = fixture({ maxCalls: 2 });
  await executeCompanyModelRequest(f.request(), "field:CEO");
  await executeCompanyModelRequest(f.request(), "field:核心业务");
  assert.equal((await executeCompanyModelRequest(f.request(), "field:CEO")).replayed, true);
  assert.equal((await executeCompanyModelRequest(f.request(), "field:核心业务")).replayed, true);
  assert.equal(Object.keys(f.saved()).length, 2); assert.equal(f.fetches(), 2);
});
test("unconfirmed response checkpoint preserves output and warns without retrying a paid call", async () => {
  const f = fixture({ persist: async () => ({ ok: false, error: "storage offline" }) });
  const request = f.request({ appendAuditEvent: () => { throw new Error("audit offline"); } });
  const result = await executeCompanyModelRequest(request, "whole");
  assert.equal(result.value.text, "generated"); assert.match(result.checkpointWarning.error, /storage offline/);
  assert.deepEqual(request.context.companyModelCheckpointWarnings, [result.checkpointWarning]);
  assert.equal(f.fetches(), 1); assert.equal(f.ledger().calls.length, 1);
  assert.equal(f.ledger().calls[0].status, "uncertain"); assert.deepEqual(f.saved(), {});
});
test("corrupt company model artifacts cannot trigger a fresh paid call", async () => {
  const f = fixture(); await executeCompanyModelRequest(f.request(), "whole");
  Object.values(f.saved())[0].artifactsByStage.response.result.value = null;
  await assert.rejects(executeCompanyModelRequest(f.request(), "whole"), /结构化对象/);
  assert.equal(f.fetches(), 1);
});

test("usage and response trace failures persist with the original response and survive checkpoint replay", async () => {
  const f = fixture();
  const request = f.request({ recordUsage: () => { throw new Error("usage offline"); },
    traceResponse: async () => { throw new Error("trace offline"); } });
  const first = await executeCompanyModelRequest(request, "whole");
  assert.equal(first.value.text, "generated");
  assert.equal(request.context.companyModelCheckpointWarnings.length, 2);
  const next = f.request();
  const restored = await executeCompanyModelRequest(next, "whole");
  assert.equal(restored.replayed, true);
  assert.deepEqual(restored.modelCallWarnings, first.modelCallWarnings);
  assert.deepEqual(next.context.companyModelCheckpointWarnings, request.context.companyModelCheckpointWarnings);
  assert.equal(f.fetches(), 1); assert.equal(f.ledger().calls.length, 1);
});

test("company checkpoint is confirmed before a successful budget settlement", async () => {
  const events = [];
  const context = {
    radarBusinessTaskId: "task",
    modelCallOutputTokenLimit: 128,
    modelCallBudget: {
      reserve: async () => { events.push("reserve"); return { ok: true, reservationId: "r" }; },
      settle: async ({ status }) => { events.push(`settle:${status}`); return { ok: true }; }
    },
    checkpointData: {},
    checkpoint: async patch => {
      events.push("checkpoint");
      context.checkpointData = { ...context.checkpointData, ...structuredClone(patch) };
      return { ok: true };
    }
  };
  const result = await executeCompanyModelRequest({
    config: { model: "m", provider: "fixture", baseUrl: "https://model.test" },
    operation: "analysis", messages: [{ role: "user", content: "evidence" }], context,
    timeoutMs: 1000, fetchImpl: async () => {
      events.push("fetch");
      return { ok: true, json: async () => ({ value: { text: "body" }, usage: { total_tokens: 5 } }) };
    },
    parseResponse: payload => payload.value,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  }, "whole");
  assert.equal(result.value.text, "body");
  assert.deepEqual(events.slice(0, 4), ["reserve", "fetch", "checkpoint", "settle:succeeded"]);
});
