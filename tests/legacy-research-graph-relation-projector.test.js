"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  PROJECTOR_KEY,
  projectLegacyResearchGraphRelations
} = require("../content-relation/projectors/legacy-research-graph-relation-projector.js");

test("legacy graph projector migrates only evidence-backed registered concept relations", () => {
  const projection = projectLegacyResearchGraphRelations({
    id: "report_1",
    title: "存储技术研究"
  }, [{
    id: "edge_topic",
    edgeType: "report_discusses_topic",
    objectLabel: "企业存储",
    objectNormalizedKey: "企业存储",
    evidenceText: "企业存储正在进入新的架构周期。",
    confidence: 0.9,
    extractorVersion: "research-graph-v1"
  }, {
    id: "edge_technology",
    edgeType: "report_mentions_technology",
    objectLabel: "QLC",
    evidenceText: "QLC 的容量密度持续提升。",
    confidence: 0.8
  }, {
    id: "edge_company",
    edgeType: "report_mentions_company",
    objectLabel: "未解析公司",
    evidenceText: "未解析公司推出产品。"
  }, {
    id: "edge_source",
    edgeType: "report_uses_source",
    objectLabel: "来源",
    evidenceText: "来源正文"
  }, {
    id: "edge_empty",
    edgeType: "report_mentions_standard",
    objectLabel: "NVMe",
    evidenceText: ""
  }], {
    sourceRevision: "revision_1",
    contentRevision: () => "quote_hash"
  });

  assert.equal(projection.projectorKey, PROJECTOR_KEY);
  assert.equal(projection.assertions.length, 2);
  assert.equal(projection.evidence.length, 2);
  assert.deepEqual(projection.assertions.map((item) => item.predicate), [
    "report_discusses_topic",
    "report_mentions_technology"
  ]);
  assert.equal(projection.assertions[0].acceptanceMode, "legacy_migrated");
  assert.equal(projection.assertions[0].data.legacyEdgeId, "edge_topic");
  assert.equal(projection.evidence[0].contentHash, "quote_hash");
});

test("legacy graph projector is empty without a report identity", () => {
  assert.deepEqual(projectLegacyResearchGraphRelations({}, []), {
    projectorKey: PROJECTOR_KEY,
    nodes: [],
    assertions: [],
    evidence: []
  });
});
