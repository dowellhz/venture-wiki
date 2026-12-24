"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildEntityKey,
  createDiscoveryEntityCandidate,
  normalizeDomain
} = require("../us-company/discovery-entity-candidate-model.js");

test("US discovery entity candidate prefers website domain identity", () => {
  const first = createDiscoveryEntityCandidate({
    nameEn: "Acme AI",
    website: "https://www.acme.ai/about",
    sourceUrl: "https://news.example/acme",
    discoveredAt: "2026-07-19T00:00:00.000Z"
  }, { id: () => "entity_1" });
  const renamed = createDiscoveryEntityCandidate({
    nameEn: "Acme Technologies",
    domain: "acme.ai",
    sourceUrl: "https://other.example/acme"
  });

  assert.equal(first.entityKey, renamed.entityKey);
  assert.equal(first.websiteDomain, "acme.ai");
  assert.equal(first.status, "unresolved");
  assert.equal(first.eventKeys.length, 1);
});

test("US discovery entity candidate keeps name-only matches unresolved", () => {
  const candidate = createDiscoveryEntityCandidate({
    nameEn: "Acme AI",
    sourceUrl: "https://example.com/acme"
  });
  assert.equal(candidate.entityKey, buildEntityKey({ canonicalName: "acme ai" }));
  assert.equal(candidate.resolution, null);
  assert.equal(normalizeDomain("not a domain"), "");
});
