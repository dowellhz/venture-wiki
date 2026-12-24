"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntityRelationship,
  normalizePredicate
} = require("../identity/entity-relationship.js");

test("entity relationship identity is stable across evidence changes", () => {
  const base = {
    subjectIdentityId: "identity_person",
    predicate: "works_at",
    objectIdentityId: "identity_company",
    scopeKey: "current",
    sourceRevision: "entry:4",
    now: "2026-10-05T00:00:00Z"
  };
  const first = createEntityRelationship({ ...base, evidence: { sourceId: "source_1" } });
  const second = createEntityRelationship({ ...base, evidence: { sourceId: "source_2" } });

  assert.equal(first.relationshipId, second.relationshipId);
  assert.equal(first.revision, 1);
  assert.equal(first.status, "active");
});

test("entity relationship rejects self links and unstable predicates", () => {
  assert.throws(() => createEntityRelationship({
    subjectIdentityId: "identity_1",
    predicate: "works_at",
    objectIdentityId: "identity_1",
    sourceRevision: "entry:1"
  }), /endpoints must differ/);
  assert.throws(() => normalizePredicate("Works At"), /lowercase snake_case/);
});
