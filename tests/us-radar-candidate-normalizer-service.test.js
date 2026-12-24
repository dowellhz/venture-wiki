"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createUsRadarCandidateNormalizerService
} = require("../us-company/ai/radar-candidate-normalizer-service.js");

function createService(events, overrides = {}) {
  return createUsRadarCandidateNormalizerService({
    getModelConfig: () => ({ apiKey: "key", model: "model", provider: "deepseek" }),
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    isAbortError: (error) => error?.name === "AbortError",
    modelRequestUrl: () => "https://model.test/chat",
    parseJsonObject: JSON.parse,
    readRuntimeEnv: () => "",
    recordUsage: async (...args) => events.push({ type: "usage", args }),
    ...overrides
  });
}

test("US radar candidate normalizer skips missing credentials and identity", async () => {
  const events = [];
  let service = createService(events, { getModelConfig: () => ({ requiresApiKey: true }) });
  assert.equal(await service.normalizeUsCompanyRadarCandidate({ nameEn: "Acme" }), null);
  service = createService(events);
  assert.equal(await service.normalizeUsCompanyRadarCandidate({}), null);
});

test("US radar candidate normalizer calls model and returns normalized fields", async () => {
  const events = [];
  const service = createService(events, {
    fetchImpl: async (_url, request) => {
      assert.match(request.headers.Authorization, /key/);
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({
            companyName: "Acme AI", nameEn: "Acme AI", nameZh: "艾克米",
            companyPositioningEn: "Acme AI builds an enterprise software platform.",
            companyPositioningZh: "Acme AI 是一家企业软件平台公司。", confidence: 0.9
          }) } }], usage: { prompt_tokens: 1 }
        })
      };
    }
  });
  const result = await service.normalizeUsCompanyRadarCandidate({ id: "c1", nameEn: "Acme AI" }, [{ title: "source" }]);
  assert.equal(result.nameEn, "Acme AI");
  assert.equal(result.confidence, 0.9);
  assert.equal(events.some(({ type }) => type === "usage"), true);
});

test("US radar candidate normalizer audits model failures and propagates cancellation", async () => {
  const events = [];
  let service = createService(events, { fetchImpl: async () => ({ ok: false, status: 503 }) });
  assert.equal(await service.normalizeUsCompanyRadarCandidate({ id: "c1", nameEn: "Acme" }), null);
  assert.equal(events.some(({ type }) => type === "us_company.radar.ai_normalize.failed"), true);
  const abort = Object.assign(new Error("stop"), { name: "AbortError" });
  service = createService(events, { fetchImpl: async () => { throw abort; } });
  await assert.rejects(service.normalizeUsCompanyRadarCandidate({ nameEn: "Acme" }, [], { signal: { aborted: true } }), (error) => error === abort);
});

test("US radar candidate normalizer confirms a reusable response before successful budget settlement", async () => {
  const events = [];
  let fetches = 0;
  const service = createService([], {
    fetchImpl: async () => {
      fetches += 1;
      events.push("fetch");
      return { ok: true, json: async () => ({
        choices: [{ message: { content: JSON.stringify({
          companyName: "Acme AI",
          nameEn: "Acme AI",
          companyPositioningEn: "Acme AI builds enterprise software.",
          companyPositioningZh: "Acme AI 是一家企业软件公司。",
          confidence: 0.9
        }) } }],
        usage: { total_tokens: 12 }
      }) };
    }
  });
  const context = {
    radarBusinessTaskId: "us-company-enrichment:c1",
    modelCallOutputTokenLimit: 1024,
    checkpointData: {},
    modelCallBudget: {
      reserve: async () => { events.push("reserve"); return { ok: true, reservationId: "r1" }; },
      settle: async ({ status }) => { events.push(`settle:${status}`); return { ok: true }; }
    },
    checkpoint: async (patch) => {
      events.push("checkpoint");
      context.checkpointData = { ...context.checkpointData, ...structuredClone(patch) };
      return { ok: true };
    }
  };
  const candidate = { id: "c1", nameEn: "Acme AI" };
  const pages = [{ title: "source", url: "https://example.test/source" }];
  assert.equal((await service.normalizeUsCompanyRadarCandidate(candidate, pages, context)).nameEn, "Acme AI");
  assert.deepEqual(events.slice(0, 4), ["reserve", "fetch", "checkpoint", "settle:succeeded"]);
  assert.equal((await service.normalizeUsCompanyRadarCandidate(candidate, pages, context)).nameEn, "Acme AI");
  assert.equal(fetches, 1);
});
