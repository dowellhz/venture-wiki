const assert = require("node:assert/strict");
const test = require("node:test");
const { createResearchGraphService } = require("../report/research-graph-service.js");
const {
  createTestResearchGraphRuntimePort
} = require("./helpers/research-graph-runtime-port.js");

test("research graph returns reports related by shared graph nodes", async () => {
  const rowsById = new Map([
    ["rgn_report_main", {
      id: "rgn_report_main",
      node_type: "report",
      label: "主报告",
      normalized_key: "entry:main",
      entry_id: "main",
      source_id: null,
      data: {}
    }],
    ["rgn_topic_memory", {
      id: "rgn_topic_memory",
      node_type: "topic",
      label: "存储系统",
      normalized_key: "存储系统",
      entry_id: null,
      source_id: null,
      data: {}
    }],
    ["rgn_report_related", {
      id: "rgn_report_related",
      node_type: "report",
      label: "相关报告",
      normalized_key: "entry:related",
      entry_id: "related",
      source_id: null,
      data: {}
    }]
  ]);
  const store = {
    isEnabled: () => true,
    query: async (sql, params) => {
      if (/FROM research_graph_edges/i.test(sql) && /WITH related/i.test(sql)) {
        assert.deepEqual(params[0], ["rgn_topic_memory"]);
        assert.equal(params[1], "main");
        return {
          rows: [{
            ...rowsById.get("rgn_report_related"),
            shared_count: "1",
            latest_edge_at: "2026-06-25T00:00:00.000Z"
          }]
        };
      }
      if (/FROM research_graph_edges/i.test(sql)) {
        return {
          rows: [{
            id: "edge_main_topic",
            edge_type: "report_discusses_topic",
            from_node_id: "rgn_report_main",
            to_node_id: "rgn_topic_memory",
            report_entry_id: "main",
            source_id: "",
            confidence: "0.7",
            evidence_text: "",
            extractor_version: "test",
            data: {}
          }]
        };
      }
      if (/FROM research_graph_nodes/i.test(sql)) {
        return { rows: params[0].map((id) => rowsById.get(id)).filter(Boolean) };
      }
      return { rows: [] };
    }
  };
  const service = createResearchGraphService({
    runtimePort: createTestResearchGraphRuntimePort(store)
  });

  const graph = await service.getReportGraph("main");

  assert.equal(graph.ok, true);
  assert(graph.adjacentReports.some((node) => node.entryId === "related"));
  assert(graph.nodes.some((node) => node.type === "report" && node.entryId === "related"));
  assert.equal(graph.adjacentReports[0].data.sharedCount, 1);
});
