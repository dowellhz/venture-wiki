"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildLocalGraph } = require("../content-relation/relation-graph-service.js");

test("local relation graph reuses relation DTO with bounded nodes and edges", () => {
  const graph = buildLocalGraph({
    entity: { refType: "wiki_entry", refId: "entry_1" },
    outgoing: [{
      id: "relation_1",
      predicate: "report_mentions_company",
      label: "提及公司",
      trustTier: "extracted",
      reviewStatus: "manual_confirmed",
      evidenceCount: 2,
      supportCount: 2,
      conflictCount: 0,
      subject: {
        id: "report_node",
        type: "report",
        label: "行业报告",
        refType: "wiki_entry",
        refId: "entry_1"
      },
      object: {
        id: "company_node",
        type: "company",
        label: "示例公司",
        refType: "wiki_entry",
        refId: "company_1"
      }
    }]
  }, { nodeLimit: 10, edgeLimit: 10 });

  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].supportCount, 2);
  assert.equal(graph.nodes.find((item) => item.id === "company_node").entryId, "company_1");
  assert.equal(graph.depth, 1);
});

test("local relation graph reports truncation at hard limits", () => {
  const graph = buildLocalGraph({
    outgoing: [{
      id: "relation_1",
      subject: { id: "node_1" },
      object: { id: "node_2" }
    }, {
      id: "relation_2",
      subject: { id: "node_1" },
      object: { id: "node_3" }
    }]
  }, { nodeLimit: 2, edgeLimit: 1 });

  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.truncated, true);
});
