"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyDiscoveryEventProcessingService,
  nextRetryAt
} = require("../us-company/discovery-event-processing-service.js");

test("discovery event processor resolves accepted events into radar candidates", async () => {
  const updates = [];
  const entities = [];
  let claimOptions = null;
  const service = createUsCompanyDiscoveryEventProcessingService({
    store: {
      claimDiscoveryEvents: async (options) => {
        claimOptions = options;
        return [{
        id: "event_1",
        eventKey: "key_1",
        status: "extracting",
        sourceUrl: "https://example.com/acme",
        sourceTitle: "Acme raises",
        evidence: [{ field: "source_summary", quote: "Acme raised $12M" }]
        }];
      },
      updateDiscoveryEventProcessing: async (key, patch) => updates.push({ key, patch }),
      upsertDiscoveryEntityCandidate: async (entity) => entities.push(entity)
    },
    extractor: async () => ({
      classification: "operating_company_funding",
      isChineseCompany: false,
      events: [{
        companyName: "Acme AI",
        aliases: [],
        website: "https://acme.example",
        domain: "acme.example",
        country: "United Kingdom",
        fundingDate: "2026-07-18T00:00:00.000Z",
        fundingRound: "seed",
        fundingAmount: "$12M",
        fundingAmountScope: "round",
        investors: ["Example Ventures"],
        isOperatingCompany: true,
        confidence: 0.9,
        sourceUrl: "https://example.com/acme",
        evidence: [
          { field: "company_name", quote: "Acme AI is a startup", sourceUrl: "https://example.com/acme" },
          { field: "funding_event", quote: "raised $12M", sourceUrl: "https://example.com/acme" }
        ]
      }]
    }),
    now: () => "2026-07-19T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });

  const result = await service.processPending({ limit: 1 });
  assert.equal(result.processed, 1);
  assert.equal(result.candidates[0].nameEn, "Acme AI");
  assert.equal(result.candidates[0].fundingEvents[0].amountScope, "round");
  assert.deepEqual(claimOptions, {
    limit: 1,
    staleAfterMinutes: 30,
    fairSharePerSource: 2,
    outcomeWindowDays: 30
  });
  assert.equal(entities[0].websiteDomain, "acme.example");
  assert.deepEqual(updates.map((item) => item.patch.status), ["extracted", "entity_resolved"]);
});

test("discovery event processor persists retry timing on model failure", async () => {
  const updates = [];
  const service = createUsCompanyDiscoveryEventProcessingService({
    store: {
      claimDiscoveryEvents: async () => [{ eventKey: "key_1", status: "extracting", attemptCount: 2 }],
      updateDiscoveryEventProcessing: async (key, patch) => updates.push({ key, patch })
    },
    extractor: async () => { throw new Error("timeout"); },
    now: () => "2026-07-19T00:00:00.000Z"
  });

  const result = await service.processPending();
  assert.equal(result.failed, 1);
  assert.equal(updates[0].patch.status, "failed");
  assert.equal(updates[0].patch.nextRetryAt, "2026-07-19T00:10:00.000Z");
  assert.equal(nextRetryAt(1, () => "2026-07-19T00:00:00.000Z"), "2026-07-19T00:05:00.000Z");
});

test("discovery event processor retries transient failure-state persistence", async () => {
  let attempts = 0;
  const service = createUsCompanyDiscoveryEventProcessingService({
    store: {
      claimDiscoveryEvents: async () => [{ eventKey: "key_1", status: "extracting", attemptCount: 1 }],
      updateDiscoveryEventProcessing: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("temporary database failure");
      }
    },
    extractor: async () => { throw new Error("model timeout"); },
    now: () => "2026-07-19T00:00:00.000Z"
  });

  const result = await service.processPending();
  assert.equal(attempts, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.persistenceFailed, 0);
  assert.deepEqual(result.errors, []);
});

test("discovery event processor passes durable model context and uses owned terminal writes", async () => {
  const ownedUpdates = [];
  let receivedContext = null;
  const event = {
    eventKey: "key-owned",
    status: "extracting",
    processingAttemptId: "attempt-owned",
    attemptCount: 1,
    sourceUrl: "https://example.test/story"
  };
  const service = createUsCompanyDiscoveryEventProcessingService({
    store: {
      claimDiscoveryEvents: async () => [event],
      updateDiscoveryEventProcessingOwned: async (key, attemptId, patch) => {
        ownedUpdates.push({ key, attemptId, patch });
        return patch;
      },
      updateDiscoveryEventProcessing: async () => assert.fail("owned processing must not use the unrestricted update"),
      upsertDiscoveryEntityCandidate: async () => {}
    },
    prepareModelExecution: async () => ({
      ok: true,
      context: { radarBusinessTaskId: "us-company-discovery:key-owned", modelCallBudget: { marker: true } },
      currentEvent: () => ({ ...event, modelExecution: { revision: 2 } })
    }),
    extractor: async (_event, context) => {
      receivedContext = context;
      return { classification: "industry_news", reasonZh: "not a funding event", events: [] };
    }
  });
  const result = await service.processPending();
  assert.equal(result.rejected, 1);
  assert.equal(receivedContext.radarBusinessTaskId, "us-company-discovery:key-owned");
  assert.equal(ownedUpdates[0].attemptId, "attempt-owned");
  assert.equal(ownedUpdates[0].patch.modelExecution.revision, 2);
});
