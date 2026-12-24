"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createUsRadarDiscoveryEventExtractorService
} = require("../us-company/ai/discovery-event-extractor-service.js");

test("US discovery event extraction checkpoints the paid response before settlement", async () => {
  const sequence = [];
  let fetches = 0;
  const service = createUsRadarDiscoveryEventExtractorService({
    getModelConfig: () => ({ apiKey: "key", model: "model", provider: "deepseek" }),
    appendAuditEvent: async () => {},
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    modelRequestUrl: () => "https://model.test/chat",
    parseJsonObject: JSON.parse,
    readRuntimeEnv: () => "",
    recordUsage: async () => {},
    fetchImpl: async () => {
      fetches += 1;
      sequence.push("fetch");
      return { ok: true, json: async () => ({
        choices: [{ message: { content: JSON.stringify({
          classification: "operating_company_funding",
          reasonZh: "来源明确披露融资",
          events: [{
            companyName: "Acme AI",
            fundingAmount: "$10M",
            isOperatingCompany: true,
            confidence: 0.9,
            evidence: [
              { field: "company_name", quote: "Acme AI", sourceUrl: "https://example.test/funding" },
              { field: "funding_event", quote: "raised $10M", sourceUrl: "https://example.test/funding" }
            ]
          }]
        }) } }],
        usage: { total_tokens: 10 }
      }) };
    }
  });
  const context = {
    radarBusinessTaskId: "us-company-discovery:event-1",
    modelCallOutputTokenLimit: 1024,
    checkpointData: {},
    modelCallBudget: {
      reserve: async () => { sequence.push("reserve"); return { ok: true, reservationId: "r1" }; },
      settle: async ({ status }) => { sequence.push(`settle:${status}`); return { ok: true }; }
    },
    checkpoint: async (patch) => {
      sequence.push("checkpoint");
      context.checkpointData = { ...context.checkpointData, ...structuredClone(patch) };
      return { ok: true };
    }
  };
  const event = { eventKey: "event-1", sourceUrl: "https://example.test/funding" };
  assert.equal((await service.extractUsCompanyDiscoveryEvent(event, context)).events[0].companyName, "Acme AI");
  assert.deepEqual(sequence.slice(0, 4), ["reserve", "fetch", "checkpoint", "settle:succeeded"]);
  assert.equal((await service.extractUsCompanyDiscoveryEvent(event, context)).events[0].companyName, "Acme AI");
  assert.equal(fetches, 1);
});
