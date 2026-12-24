const assert = require("node:assert/strict");
const test = require("node:test");
const { createResearchGraphService } = require("../report/research-graph-service.js");
const {
  createTestResearchGraphRuntimePort
} = require("./helpers/research-graph-runtime-port.js");

function withResearchGraphKnowledgeStore(store) {
  return {
    readResearchGraphKnowledgeState: async () => null,
    writeResearchGraphKnowledgeState: async () => ({ ok: true, revision: 1 }),
    ...store
  };
}

test("industry report graph filters generic shared nodes and requires at least two shared nodes", async () => {
  const calls = [];
  const store = withResearchGraphKnowledgeStore({
    isEnabled: () => true,
    query: async (sql, params) => {
      calls.push({ sql, params });
      assert.match(sql, /eligible_edges/);
      assert.match(sql, /HAVING COUNT\(DISTINCT a\.to_node_id\) >= \$3/);
      assert(Array.isArray(params[1]));
      assert(params[1].includes("技术研究"));
      assert.equal(params[2], 2);
      if (/SELECT\s+rn\.id/i.test(sql)) {
        return {
          rows: [{
            id: "rgn_report_a",
            entry_id: "entry_a",
            label: "报告A",
            relation_weight: "2"
          }, {
            id: "rgn_report_b",
            entry_id: "entry_b",
            label: "报告B",
            relation_weight: "2"
          }]
        };
      }
      assert.equal(params[3], 160);
      return {
        rows: [{
          entry_a: "entry_a",
          entry_b: "entry_b",
          shared_count: "2",
          latest_edge_at: "2026-06-25T00:00:00.000Z"
        }]
      };
    }
  });
  const service = createResearchGraphService({ runtimePort: createTestResearchGraphRuntimePort(store) });

  const graph = await service.getIndustryReportGraph();

  assert.equal(calls.length, 2);
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].data.sharedCount, 2);
});

test("industry report graph adds curated knowledge relations between reports", async () => {
  const store = withResearchGraphKnowledgeStore({
    isEnabled: () => true,
    query: async (sql) => {
      assert.match(sql, /eligible_edges/);
      if (/SELECT\s+rn\.id/i.test(sql)) {
        return {
          rows: [{
            id: "rgn_report_embodied",
            entry_id: "entry_embodied",
            label: "具身智能行业研究",
            relation_weight: "0"
          }, {
            id: "rgn_report_hand",
            entry_id: "entry_hand",
            label: "灵巧手行业研究",
            relation_weight: "0"
          }]
        };
      }
      return { rows: [] };
    }
  });
  const service = createResearchGraphService({ runtimePort: createTestResearchGraphRuntimePort(store) });

  const graph = await service.getIndustryReportGraph();

  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].type, "report_knowledge_relation");
  assert.deepEqual(graph.edges[0].data.concepts, ["具身智能", "灵巧手"]);
});

test("industry report graph annotates reports for layout sorting modes", async () => {
  const store = withResearchGraphKnowledgeStore({
    isEnabled: () => true,
    readCompanyDirectoryTaxonomy: async () => [{ level1: "机器人", level2: ["灵巧手"] }],
    query: async (sql) => {
      assert.match(sql, /eligible_edges/);
      if (/SELECT\s+rn\.id/i.test(sql)) {
        return {
          rows: [{
            id: "rgn_report_hand",
            entry_id: "entry_hand",
            label: "灵巧手行业研究",
            updated_at: "2026-06-25T00:00:00.000Z",
            relation_weight: "3"
          }]
        };
      }
      return { rows: [] };
    }
  });
  const service = createResearchGraphService({ runtimePort: createTestResearchGraphRuntimePort(store) });

  const graph = await service.getIndustryReportGraph();

  assert.equal(graph.nodes[0].data.updatedAt, "2026-06-25T00:00:00.000Z");
  assert.deepEqual(graph.nodes[0].data.category, { level1: "机器人", level2: "灵巧手" });
});

test("industry report graph uses seeded knowledge for health supplement and latent world relations", async () => {
  const store = withResearchGraphKnowledgeStore({
    isEnabled: () => true,
    query: async (sql) => {
      assert.match(sql, /eligible_edges/);
      if (/SELECT\s+rn\.id/i.test(sql)) {
        return {
          rows: [{
            id: "rgn_report_vds",
            entry_id: "entry_vds",
            label: "中国保健品行业研究",
            relation_weight: "0"
          }, {
            id: "rgn_report_vitamin",
            entry_id: "entry_vitamin",
            label: "维生素行业研究",
            relation_weight: "0"
          }, {
            id: "rgn_report_lwam",
            entry_id: "entry_lwam",
            label: "Latent World Action Model 技术研究",
            relation_weight: "0"
          }, {
            id: "rgn_report_world",
            entry_id: "entry_world",
            label: "隐式世界模型行业研究",
            relation_weight: "0"
          }]
        };
      }
      return { rows: [] };
    }
  });
  const service = createResearchGraphService({ runtimePort: createTestResearchGraphRuntimePort(store) });

  const graph = await service.getIndustryReportGraph();
  const conceptPairs = graph.edges.map((edge) => edge.data.concepts?.join("::")).filter(Boolean);

  assert(conceptPairs.includes("保健品::维生素"));
  assert(conceptPairs.includes("Latent World Action Model::世界模型"));
});
