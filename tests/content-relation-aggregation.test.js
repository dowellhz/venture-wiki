"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  aggregateRelations
} = require("../content-relation/relation-aggregation-service.js");

test("relation aggregation preserves independent assertions and deduplicates shared evidence", () => {
  const relations = aggregateRelations([
    relation({
      id: "assertion_authoritative",
      ownerId: "company_1",
      trustTier: "authoritative",
      evidence: [{ id: "evidence_shared", sourceId: "source_1" }]
    }),
    relation({
      id: "assertion_extracted",
      ownerId: "report_1",
      trustTier: "extracted",
      acceptanceMode: "manual_confirmed",
      evidence: [
        { id: "evidence_shared", sourceId: "source_1" },
        { id: "evidence_report", entryId: "report_1", url: "https://example.com/report" }
      ]
    })
  ]);

  assert.equal(relations.length, 1);
  assert.equal(relations[0].id, "assertion_authoritative");
  assert.deepEqual(relations[0].assertionIds, ["assertion_authoritative", "assertion_extracted"]);
  assert.equal(relations[0].supportCount, 2);
  assert.equal(relations[0].conflictCount, 0);
  assert.equal(relations[0].reviewStatus, "manual_confirmed");
  assert.equal(relations[0].evidence.length, 2);
  assert.deepEqual(relations[0].sourceCoverage, {
    assertionCount: 2,
    evidenceCount: 2,
    sourceCount: 1,
    entryCount: 1,
    urlCount: 1,
    ownerCount: 2
  });
});

test("relation aggregation exposes explicit contradictory assertions for review", () => {
  const relations = aggregateRelations([
    relation({ id: "support_1", ownerId: "source_1" }),
    relation({
      id: "conflict_1",
      ownerId: "source_2",
      data: { polarity: "contradict" }
    })
  ]);

  assert.equal(relations[0].supportCount, 1);
  assert.equal(relations[0].conflictCount, 1);
  assert.equal(relations[0].reviewStatus, "conflicted");
});

test("relation aggregation keeps different canonical targets separate", () => {
  const relations = aggregateRelations([
    relation({ id: "relation_1" }),
    relation({
      id: "relation_2",
      object: { id: "company_2", refType: "wiki_entry", refId: "company_2" }
    })
  ]);

  assert.equal(relations.length, 2);
});

test("relation aggregation merges duplicate current roles from company and person projectors", () => {
  const relations = aggregateRelations([
    relation({
      id: "company_projection",
      predicate: "person_current_role_at_company",
      ownerId: "company_1",
      scopeKey: "person_current_role_at_company|ceo||",
      data: { role: "CEO", relationType: "current_role" },
      subject: { id: "person_node", refType: "wiki_entry", refId: "person_1" },
      object: { id: "company_node", refType: "wiki_entry", refId: "company_1" }
    }),
    relation({
      id: "person_projection",
      predicate: "person_current_role_at_company",
      ownerId: "person_1",
      scopeKey: "person_current_role_at_company|ceo、董事长||",
      data: { role: "CEO、董事长", relationType: "current_role" },
      subject: { id: "person_node", refType: "wiki_entry", refId: "person_1" },
      object: { id: "company_node", refType: "wiki_entry", refId: "company_1" }
    })
  ]);

  assert.equal(relations.length, 1);
  assert.equal(relations[0].supportCount, 2);
  assert.equal(relations[0].data.role, "CEO、董事长");
  assert.deepEqual(relations[0].data.roles, ["CEO", "董事长"]);
});

test("relation aggregation removes roles already covered by founder CEO titles", () => {
  const relations = aggregateRelations([
    relation({
      id: "company_projection",
      predicate: "person_current_role_at_company",
      data: { role: "CEO" }
    }),
    relation({
      id: "person_projection",
      predicate: "person_current_role_at_company",
      data: { role: "创始人兼CEO、法定代表人" }
    })
  ]);

  assert.equal(relations[0].data.role, "创始人兼 CEO、法定代表人");
  assert.deepEqual(relations[0].data.roles, ["创始人兼 CEO", "法定代表人"]);
});

function relation(overrides = {}) {
  return {
    id: "assertion_1",
    predicate: "report_mentions_company",
    ownerType: "wiki_entry",
    ownerId: "report_1",
    trustTier: "extracted",
    acceptanceMode: "auto_accepted",
    confidence: 0.8,
    scopeKey: "",
    subject: { id: "report_node", refType: "wiki_entry", refId: "report_1" },
    object: { id: "company_node", refType: "wiki_entry", refId: "company_1" },
    evidence: [],
    data: {},
    ...overrides
  };
}
