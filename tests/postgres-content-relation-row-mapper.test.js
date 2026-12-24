const assert = require("node:assert/strict");
const test = require("node:test");
const {
  mapRelationRow
} = require("../storage/postgres/content-relation/postgres-content-relation-row-mapper.js");

test("content relation row mapper builds typed subject and object relations", () => {
  const relation = mapRelationRow({
    id: "assertion_1",
    confidence: "0.8",
    subject_node_id: "subject_1",
    subject_display_type: "person",
    object_node_id: "object_1",
    object_display_type: "company",
    evidence: [{ id: "evidence_1" }]
  });

  assert.equal(relation.confidence, 0.8);
  assert.deepEqual(relation.subject, {
    id: "subject_1",
    type: "person",
    label: undefined,
    refType: undefined,
    refId: undefined,
    lifecycleStatus: undefined
  });
  assert.equal(relation.object.type, "company");
  assert.equal(relation.evidence[0].id, "evidence_1");
});
