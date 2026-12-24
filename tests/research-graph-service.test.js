const assert = require("node:assert/strict");
const test = require("node:test");
const {
  EXTRACTOR_VERSION,
  buildReportGraph,
  createResearchGraphService,
  extractCompanyTerms,
  extractMetricTerms,
  extractPendingReferences,
  extractStandardTerms,
  extractTechnologyTerms
} = require("../report/research-graph-service.js");
const {
  createTestResearchGraphRuntimePort
} = require("./helpers/research-graph-runtime-port.js");

test("research graph service preserves public facade exports", () => {
  assert.equal(typeof createResearchGraphService, "function");
  assert.equal(typeof buildReportGraph, "function");
  assert.equal(typeof extractCompanyTerms, "function");
  assert.equal(typeof extractMetricTerms, "function");
  assert.equal(typeof extractPendingReferences, "function");
  assert.equal(typeof extractStandardTerms, "function");
  assert.equal(typeof extractTechnologyTerms, "function");
  assert.equal(EXTRACTOR_VERSION, "research-graph-v1");
});

test("research graph service reports disabled postgres dependency through facade", async () => {
  const service = createResearchGraphService({
    runtimePort: createTestResearchGraphRuntimePort({ isEnabled: () => false })
  });

  const reportGraph = await service.getReportGraph("entry_1");
  const industryGraph = await service.getIndustryReportGraph();
  const candidates = await service.getKnowledgeRelationCandidates();

  assert.equal(reportGraph.ok, false);
  assert.equal(industryGraph.ok, false);
  assert.equal(candidates.ok, false);
  assert.deepEqual(reportGraph.nodes, []);
  assert.deepEqual(industryGraph.edges, []);
  assert.deepEqual(candidates.candidates, []);
});

test("research graph service can disable legacy graph writes after migration", async () => {
  let reads = 0;
  const service = createResearchGraphService({
    runtimePort: createTestResearchGraphRuntimePort({
      isEnabled: () => true,
      query: async () => ({ rows: [] }),
      readEntryById: async () => {
        reads += 1;
        return null;
      }
    }),
    writesEnabled: false
  });

  assert.equal(service.isWriteEnabled(), false);
  const result = await service.rebuildReportGraph("report_1");
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "legacy-research-graph-writes-disabled");
  assert.equal(reads, 0);
});

test("research graph write receives its execution transaction guard through composition", async () => {
  const execution = { taskId: "task_1", executionId: "execution_1" };
  let guarded = null;
  const service = createResearchGraphService({
    runtimePort: createTestResearchGraphRuntimePort({
      isEnabled: () => true,
      query: async () => ({ rows: [] }),
      readEntryById: async () => ({
        id: "report_1",
        type: "行业",
        renderMode: "markdown",
        title: "测试行业研究",
        status: "已发布",
        updatedAt: "2026-09-30T00:00:00.000Z",
        sourceIds: [],
        sections: {}
      })
    }, {
      withRelationExecutionTransaction: async (_store, actualExecution, target, action) => {
      guarded = { actualExecution, target };
      const tx = { query: async () => ({ rows: [] }) };
      return action(tx);
      }
    })
  });

  const result = await service.rebuildReportGraph("report_1", { relationExecution: execution });

  assert.equal(result.ok, true);
  assert.equal(guarded.actualExecution, execution);
  assert.deepEqual(guarded.target, {
    ownerType: "wiki_entry",
    ownerId: "report_1",
    projectorKey: "industry_research_graph_v1",
    ownerUpdatedAt: "2026-09-30T00:00:00.000Z"
  });
});
