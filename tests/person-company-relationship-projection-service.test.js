"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonCompanyRelationshipProjectionService
} = require("../identity/person-company-relationship-projection-service.js");

test("person relationship projection writes only structured company-id links", async () => {
  const writes = [];
  const service = createPersonCompanyRelationshipProjectionService({
    findIdentityByResource: async ({ canonicalResourceId }) => (
      canonicalResourceId === "company_1" ? { identityId: "identity_company_1" } : null
    ),
    listRelationships: async () => [],
    upsertRelationship: async (payload) => {
      writes.push(payload);
      return { ok: true, relationshipId: payload.relationship.relationshipId, revision: 1 };
    },
    revokeRelationship: async () => ({ ok: true }),
    now: () => "2026-10-05T00:00:00Z"
  });

  const result = await service.projectPersonCompanyRelationships({
    personIdentityId: "identity_person_1",
    entry: {
      id: "person_1",
      type: "人物",
      entryRevision: 4,
      personProfile: { companyRelations: [
        { companyEntryId: "company_1", companyName: "星辰科技", role: "CEO", relationType: "current_role" },
        { companyName: "只有名称的公司", role: "顾问" },
        { companyEntryId: "company_missing", role: "董事", relationType: "board_member" }
      ] }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.projected, 1);
  assert.deepEqual(result.pending, [{
    companyEntryId: "company_missing",
    reason: "company identity unavailable"
  }]);
  assert.equal(writes[0].relationship.predicate, "works_at");
  assert.equal(writes[0].relationship.sourceRevision, "entry:4");
  assert.equal(writes[0].expectedRevision, 0);
});

test("person relationship projection ignores a late older publication event", async () => {
  let writes = 0;
  const service = createPersonCompanyRelationshipProjectionService({
    findIdentityByResource: async () => ({ identityId: "identity_company_1" }),
    listRelationships: async () => [{
      relationshipId: relationshipIdForKnownFact(),
      revision: 3,
      sourceRevision: "entry:8"
    }],
    upsertRelationship: async () => { writes += 1; return { ok: true }; },
    revokeRelationship: async () => ({ ok: true }),
    now: () => "2026-10-05T00:00:00Z"
  });

  const result = await service.projectPersonCompanyRelationships({
    personIdentityId: "identity_person_1",
    entry: personEntry(7)
  });

  assert.equal(result.ok, true);
  assert.equal(result.staleSkipped, 1);
  assert.equal(writes, 0);
});

test("person relationship projection revokes omitted facts only for a complete snapshot", async () => {
  const revoked = [];
  const service = createPersonCompanyRelationshipProjectionService({
    findIdentityByResource: async () => ({ identityId: "identity_company_1" }),
    listRelationships: async () => [{
      relationshipId: "relationship_removed",
      revision: 2,
      sourceRevision: "entry:3",
      evidence: { entryId: "person_1" }
    }],
    upsertRelationship: async () => ({ ok: true }),
    revokeRelationship: async (payload) => {
      revoked.push(payload);
      return { ok: true, relationshipId: payload.relationshipId, revision: 3 };
    }
  });

  const result = await service.projectPersonCompanyRelationships({
    personIdentityId: "identity_person_1",
    entry: { id: "person_1", type: "人物", entryRevision: 4, personProfile: { companyRelations: [] } }
  });

  assert.equal(result.ok, true);
  assert.equal(result.revoked, 1);
  assert.deepEqual(revoked[0], {
    relationshipId: "relationship_removed",
    expectedRevision: 2,
    actor: "entry-identity-projector",
    reason: "relationship removed from published person snapshot"
  });
});

test("person relationship projection reuses a relation reached through an identity redirect", async () => {
  const writes = [];
  const service = createPersonCompanyRelationshipProjectionService({
    findIdentityByResource: async () => ({ identityId: "identity_company_1" }),
    listRelationships: async () => [{
      relationshipId: "relationship_before_person_merge",
      subjectIdentityId: "identity_person_survivor",
      objectIdentityId: "identity_company_1",
      predicate: "works_at",
      scopeKey: "current_role",
      revision: 2,
      sourceRevision: "entry:3",
      evidence: { entryId: "person_duplicate" }
    }],
    upsertRelationship: async (payload) => {
      writes.push(payload);
      return { ok: true, relationshipId: payload.relationship.relationshipId, revision: 3 };
    },
    revokeRelationship: async () => ({ ok: true })
  });

  const result = await service.projectPersonCompanyRelationships({
    personIdentityId: "identity_person_survivor",
    entry: personEntry(4)
  });

  assert.equal(result.ok, true);
  assert.equal(writes[0].relationship.relationshipId, "relationship_before_person_merge");
  assert.equal(writes[0].expectedRevision, 2);
});

function relationshipIdForKnownFact() {
  const { createEntityRelationship } = require("../identity/entity-relationship.js");
  return createEntityRelationship({
    subjectIdentityId: "identity_person_1",
    predicate: "works_at",
    objectIdentityId: "identity_company_1",
    scopeKey: "current_role",
    sourceRevision: "entry:8"
  }).relationshipId;
}

function personEntry(revision) {
  return {
    id: "person_1",
    type: "人物",
    entryRevision: revision,
    personProfile: { companyRelations: [{
      companyEntryId: "company_1",
      role: "CEO",
      relationType: "current_role"
    }] }
  };
}
