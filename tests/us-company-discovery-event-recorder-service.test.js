"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyDiscoveryEventRecorder
} = require("../us-company/discovery-event-recorder-service.js");

test("US discovery recorder stores unique source observations without changing candidates", async () => {
  const stored = [];
  const audits = [];
  const recorder = createUsCompanyDiscoveryEventRecorder({
    eventStore: {
      upsertDiscoveryEvent: async (event) => {
        stored.push(event);
        return event;
      }
    },
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    id: () => `event_${stored.length + 1}`
  });
  const result = await recorder.recordItems([
    { title: "Acme raises $20M", link: "https://example.com/acme?utm_source=rss" },
    { title: "Acme duplicate", link: "https://example.com/acme?fbclid=x" },
    { title: "Market overview", link: "https://example.com/overview" }
  ], { id: "source_1" }, {
    discoveredAt: "2026-07-19T00:00:00.000Z",
    discoveryRunId: "run_1"
  });

  assert.equal(result.observed, 3);
  assert.equal(result.unique, 2);
  assert.equal(result.stored, 2);
  assert.equal(stored[0].normalizedUrl, "https://example.com/acme");
  assert.equal(audits[0].type, "us_company.discovery.shadow_record");
});

test("US discovery recorder contains individual storage failures", async () => {
  const recorder = createUsCompanyDiscoveryEventRecorder({
    eventStore: {
      upsertDiscoveryEvent: async () => {
        throw new Error("schema not migrated");
      }
    }
  });

  const result = await recorder.recordItems([
    { title: "Acme raises", link: "https://example.com/acme" }
  ], { id: "source_1" });

  assert.equal(result.failed, 1);
  assert.equal(result.stored, 0);
});

test("US discovery recorder aggregates legacy candidates only as unresolved entities", async () => {
  const entities = [];
  const recorder = createUsCompanyDiscoveryEventRecorder({
    eventStore: {
      upsertDiscoveryEntityCandidate: async (entity) => entities.push(entity)
    },
    id: () => "entity_1"
  });
  const result = await recorder.recordCandidates([{
    nameEn: "Acme AI",
    sourceUrl: "https://example.com/acme",
    discoveredAt: "2026-07-19T00:00:00.000Z"
  }], { discoveryRunId: "run_1" });

  assert.equal(result.stored, 1);
  assert.equal(entities[0].status, "unresolved");
  assert.equal(entities[0].canonicalName, "Acme AI");
});
