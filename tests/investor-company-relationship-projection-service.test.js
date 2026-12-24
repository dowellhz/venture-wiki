"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createInvestorCompanyRelationshipProjectionService
} = require("../identity/investor-company-relationship-projection-service.js");

function createService(overrides = {}) {
  const calls = { registrations: [], upserts: [], revokes: [] };
  const service = createInvestorCompanyRelationshipProjectionService({
    readFundingBundle: async () => ({
      projection: { sourceRevision: "funding:3:abc" },
      canonicalEvents: [{
        id: "event_1",
        round: "B",
        sourceIds: ["source_1"],
        equityInvestors: [{ id: "investor_1", name: "Fund A", entityType: "organization", confidence: 0.95 }],
        fieldEvidence: { equityInvestors: { projectionEligible: true, sourceIds: ["source_1"] } }
      }]
    }),
    findIdentityByResource: async () => ({ identityId: "company_identity" }),
    registerIdentity: async (payload) => {
      calls.registrations.push(payload);
      return { ok: true, identityId: payload.identity.identityId };
    },
    listRelationships: async () => [],
    upsertRelationship: async (payload) => {
      calls.upserts.push(payload);
      return { ok: true, relationshipId: payload.relationship.relationshipId, revision: 1 };
    },
    revokeRelationship: async (payload) => {
      calls.revokes.push(payload);
      return { ok: true, relationshipId: payload.relationshipId, revision: payload.expectedRevision + 1 };
    },
    now: () => "2026-10-05T00:00:00.000Z",
    ...overrides
  });
  return { service, calls };
}

test("funding projection registers an organization resource and projects invested_in", async () => {
  const { service, calls } = createService();
  const result = await service.projectUsCompanyFundingRelationships({ companyId: "us_1" });

  assert.equal(result.ok, true);
  assert.equal(result.projected, 1);
  assert.equal(calls.registrations[0].identity.entityType, "organization");
  assert.equal(calls.registrations[0].identity.canonicalResourceType, "investor_entity");
  assert.equal(calls.registrations[0].identity.canonicalResourceId, "investor_1");
  assert.equal(calls.upserts[0].relationship.predicate, "invested_in");
  assert.equal(calls.upserts[0].relationship.objectIdentityId, "company_identity");
  assert.deepEqual(calls.upserts[0].relationship.evidence.eventIds, ["event_1"]);
});

test("unknown investor type stays pending and preserves existing relationships", async () => {
  const { service, calls } = createService({
    readFundingBundle: async () => ({
      projection: { sourceRevision: "funding:3:def" },
      canonicalEvents: [{
        id: "event_2",
        investors: [{ id: "investor_unknown", name: "Unknown A", entityType: "unknown" }],
        fieldEvidence: { investors: { projectionEligible: true } }
      }]
    }),
    listRelationships: async () => [{
      relationshipId: "existing", predicate: "invested_in", revision: 2,
      evidence: { companyId: "us_1" }, data: { investorEntityId: "old" }
    }]
  });
  const result = await service.projectUsCompanyFundingRelationships({ companyId: "us_1" });

  assert.equal(result.ok, true);
  assert.equal(result.pending[0].investorEntityId, "investor_unknown");
  assert.equal(calls.registrations.length, 0);
  assert.equal(calls.revokes.length, 0);
});

test("projection fails retryably until the published company identity exists", async () => {
  const { service, calls } = createService({ findIdentityByResource: async () => null });
  const result = await service.projectUsCompanyFundingRelationships({ companyId: "us_1" });

  assert.equal(result.ok, false);
  assert.equal(result.code, "INVESTOR_RELATIONSHIP_COMPANY_IDENTITY_UNAVAILABLE");
  assert.equal(result.contentRetained, true);
  assert.equal(calls.registrations.length, 0);
});

test("projection retains content when the funding source revision is unavailable", async () => {
  const service = createInvestorCompanyRelationshipProjectionService({
    readFundingBundle: async () => ({ projection: {}, canonicalEvents: [] }),
    findIdentityByResource: async () => ({ identityId: "company_identity_1" }),
    registerIdentity: async () => ({ ok: true }),
    listRelationships: async () => [],
    upsertRelationship: async () => ({ ok: true }),
    revokeRelationship: async () => ({ ok: true })
  });

  const result = await service.projectUsCompanyFundingRelationships({ companyId: "company_1" });

  assert.equal(result.ok, false);
  assert.equal(result.code, "INVESTOR_RELATIONSHIP_SOURCE_REVISION_REQUIRED");
  assert.equal(result.contentRetained, true);
});
