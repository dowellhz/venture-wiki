"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyDiscoveryEntityResolutionService
} = require("../us-company/discovery-entity-resolution-service.js");

test("discovery entity resolver prefers exact website-domain identity", async () => {
  const service = createUsCompanyDiscoveryEntityResolutionService({
    readCompanies: async () => [{
      id: "company_1",
      title: "Acme Robotics",
      website: "https://www.acme.example/about"
    }]
  });
  const result = await service.resolve({
    nameEn: "Acme AI",
    website: "https://acme.example"
  });
  assert.equal(result.status, "linked_existing");
  assert.equal(result.existingCompanyId, "company_1");
  assert.equal(result.confidence, 1);
});

test("discovery entity resolver links exact aliases but rejects ambiguous matches", async () => {
  const linked = createUsCompanyDiscoveryEntityResolutionService({
    readCompanies: async () => [{ id: "company_1", title: "Acme Technologies", aliases: ["Acme AI"] }]
  });
  assert.equal((await linked.resolve({ nameEn: "Acme AI" })).status, "linked_existing");

  const ambiguous = createUsCompanyDiscoveryEntityResolutionService({
    readCompanies: async () => [
      { id: "company_1", title: "Acme AI" },
      { id: "company_2", aliases: ["Acme AI"] }
    ]
  });
  assert.equal((await ambiguous.resolve({ nameEn: "Acme AI" })).status, "ambiguous");
});

test("discovery entity resolver reuses one exact pending entity identity", async () => {
  const service = createUsCompanyDiscoveryEntityResolutionService({
    readCompanies: async () => [],
    readEntityCandidates: async () => [{
      id: "entity_1",
      entityKey: "stable_key",
      canonicalName: "Acme AI"
    }]
  });
  const result = await service.resolve({ nameEn: "Acme AI", website: "https://acme.example" });
  assert.equal(result.status, "new_entity");
  assert.equal(result.entityCandidateId, "entity_1");
  assert.equal(result.entityKey, "stable_key");
});
