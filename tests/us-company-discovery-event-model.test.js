"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildDiscoveryEventKey,
  createDiscoveryEvent,
  mergeDiscoveryEvent,
  normalizeDiscoveryUrl
} = require("../us-company/discovery-event-model.js");

test("US discovery event normalizes tracking URLs into a stable identity", () => {
  const first = createDiscoveryEvent({
    sourceUrl: "https://Example.com/funding/acme/?utm_source=newsletter#details",
    sourceTitle: "Acme raises $20M",
    discoveredAt: "2026-07-19T01:00:00.000Z"
  }, { id: () => "event_1" });
  const second = createDiscoveryEvent({
    sourceUrl: "https://example.com/funding/acme?fbclid=tracking",
    discoveredAt: "2026-07-19T02:00:00.000Z"
  }, { id: () => "event_2" });

  assert.equal(first.normalizedUrl, "https://example.com/funding/acme");
  assert.equal(first.eventKey, second.eventKey);
  assert.equal(first.id, "event_1");
});

test("US discovery event merge preserves first sighting and accumulates evidence", () => {
  const existing = createDiscoveryEvent({
    id: "event_1",
    sourceUrl: "https://example.com/acme",
    discoveredAt: "2026-07-18T01:00:00.000Z",
    evidence: [{ field: "company", sourceUrl: "https://example.com/acme", quote: "Acme" }]
  });
  const merged = mergeDiscoveryEvent(existing, {
    sourceUrl: "https://example.com/acme?utm_medium=rss",
    companyName: "Acme",
    discoveredAt: "2026-07-19T01:00:00.000Z",
    evidence: [{ field: "amount", sourceUrl: "https://example.com/acme", quote: "$20M" }]
  });

  assert.equal(merged.id, "event_1");
  assert.equal(merged.firstSeenAt, "2026-07-18T01:00:00.000Z");
  assert.equal(merged.lastSeenAt, "2026-07-19T01:00:00.000Z");
  assert.equal(merged.occurrenceCount, 2);
  assert.equal(merged.companyName, "Acme");
  assert.equal(merged.evidence.length, 2);
});

test("US discovery event falls back to title and date identity without a URL", () => {
  assert.equal(
    buildDiscoveryEventKey({
      sourceTitle: "Acme raises seed funding",
      sourcePublishedAt: "2026-07-19T08:00:00.000Z"
    }),
    buildDiscoveryEventKey({
      sourceTitle: "Acme raises seed funding",
      sourcePublishedAt: "2026-07-19T12:00:00.000Z"
    })
  );
  assert.equal(normalizeDiscoveryUrl("not-a-url"), "not-a-url");
});
