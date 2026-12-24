"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createUsCompanyDiscoveryEventModelRuntimeService
} = require("../us-company/discovery-event-model-runtime-service.js");
const {
  createUsRadarDiscoveryEventExtractorService
} = require("../us-company/ai/discovery-event-extractor-service.js");

function createStore(event) {
  let current = structuredClone(event);
  return {
    current: () => structuredClone(current),
    replaceAttempt(attemptId) {
      current = { ...current, status: "extracting", processingAttemptId: attemptId };
    },
    store: {
      commitDiscoveryEventModelExecution: async (eventKey, attemptId, execution, { expectedRevision }) => {
        const actualRevision = Number(current.modelExecution?.revision || 0);
        if (current.eventKey !== eventKey || current.status !== "extracting"
          || current.processingAttemptId !== attemptId || actualRevision !== expectedRevision) {
          return { ok: false, code: "US_DISCOVERY_EVENT_OWNER_CONFLICT", retryable: false };
        }
        const saved = { ...structuredClone(execution), revision: expectedRevision + 1 };
        current = { ...current, modelExecution: saved };
        return { ok: true, event: structuredClone(current), execution: saved, revision: saved.revision };
      }
    }
  };
}

test("US discovery event reuses a confirmed paid response after a new processing attempt", async () => {
  const fixture = createStore({
    eventKey: "event-1",
    status: "extracting",
    processingAttemptId: "attempt-1",
    attemptCount: 2,
    sourceUrl: "https://example.test/funding",
    firstSeenAt: "2026-09-01T00:00:00.000Z"
  });
  let clock = Date.parse("2026-09-30T00:00:00.000Z");
  let fetches = 0;
  const runtime = createUsCompanyDiscoveryEventModelRuntimeService({
    store: fixture.store,
    now: () => clock
  });
  const extractor = createUsRadarDiscoveryEventExtractorService({
    getModelConfig: () => ({ apiKey: "key", model: "model", provider: "deepseek" }),
    appendAuditEvent: async () => {},
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    modelRequestUrl: () => "https://model.test/chat",
    parseJsonObject: JSON.parse,
    readRuntimeEnv: () => "",
    recordUsage: async () => {},
    fetchImpl: async () => {
      fetches += 1;
      return { ok: true, json: async () => ({
        choices: [{ message: { content: JSON.stringify({
          classification: "industry_news",
          reasonZh: "行业报道",
          events: []
        }) } }],
        usage: { total_tokens: 10 }
      }) };
    }
  });

  const first = await runtime.prepare(fixture.current());
  assert.equal(first.ok, true);
  assert.equal((await extractor.extractUsCompanyDiscoveryEvent(fixture.current(), first.context)).classification, "industry_news");
  assert.equal(fetches, 1);
  assert.equal(fixture.current().modelExecution.modelBudget.calls[0].status, "succeeded");
  assert.equal(fixture.current().modelExecution.modelBudget.migration.history.attemptCount, 2);

  fixture.replaceAttempt("attempt-2");
  clock += 1000;
  const resumed = await runtime.prepare(fixture.current());
  assert.equal(resumed.ok, true);
  assert.equal((await extractor.extractUsCompanyDiscoveryEvent(fixture.current(), resumed.context)).classification, "industry_news");
  assert.equal(fetches, 1);
});

test("US discovery event runtime rejects a replaced processing owner", async () => {
  const fixture = createStore({
    eventKey: "event-2",
    status: "extracting",
    processingAttemptId: "attempt-current",
    attemptCount: 1
  });
  const runtime = createUsCompanyDiscoveryEventModelRuntimeService({ store: fixture.store });
  const stale = await runtime.prepare({ ...fixture.current(), processingAttemptId: "attempt-stale" });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "US_DISCOVERY_EVENT_OWNER_CONFLICT");
});
