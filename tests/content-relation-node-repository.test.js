"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresContentRelationNodeRepository
} = require("../storage/postgres/content-relation/postgres-content-relation-node-repository.js");

test("canonical node lookup excludes non-knowledge references and uses exact normalized labels", async () => {
  let captured = null;
  const repository = createPostgresContentRelationNodeRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql, params };
        return {
          rows: [{
            id: "node_1",
            display_type: "funding_event",
            canonical_ref_type: "us_funding_event",
            canonical_ref_id: "event_1",
            label: "Acme Series A",
            normalized_key: "acme series a",
            data: { round: "Series A" }
          }]
        };
      }
    }
  });

  const nodes = await repository.readCanonicalNodesByLabels({
    displayType: "funding_event",
    labels: ["Acme Series A", "ACME SERIES A"]
  });

  assert.deepEqual(captured.params, ["funding_event", ["acme series a"], 100]);
  assert.match(captured.sql, /canonical_ref_type NOT IN/);
  assert.equal(nodes[0].canonicalRefId, "event_1");
  assert.equal(nodes[0].data.round, "Series A");
});
