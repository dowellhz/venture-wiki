"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  CONTROL_PLANE_MODULE_CAPABILITIES
} = require("../control-plane/module.js");
const {
  createServerControlPlaneCapabilities
} = require("../server/server-control-plane-capabilities.js");

test("server Control Plane operation port reads every source through versioned contracts", async () => {
  const requests = [];
  const catalog = {
    executeContract: async (request) => {
      requests.push(request);
      if (request.name === "workflow.job.status") return { ok: true, jobs: [] };
      if (request.name === "automation.wiki-lint.status") return { runs: [] };
      if (request.name === "automation.cn-radar.status") return { candidates: [], runs: [] };
      if (request.name === "us-company.radar.runs") return [];
      if (request.name === "content-generation.batch.recent") return [];
      if (request.name === "retrieval.relation.projection-tasks") return { tasks: [] };
      return { ok: true };
    }
  };
  const repository = {
    readMaintenanceEvidenceInputs: async () => ({
      versions: [{ id: "version_1", entry_id: "entry_1", version_no: 1 }],
      executions: [],
      knowledgeGaps: [],
      integrityAudits: []
    }),
    readTokenUsagePeriodAggregates: async () => [{
      at: new Date().toISOString(),
      type: "问答",
      inputTokens: 2,
      outputTokens: 1,
      totalTokens: 3,
      calls: 1
    }],
    readTokenUsageGrandTotals: async () => []
  };
  const stateStore = { readAuditEvents: async () => [] };
  const runtimeConfigPort = {
    readModelConfig: async () => ({ activeId: "main" }),
    readRuntimeConfig: async () => ({ crawler: {} }),
    readConsistency: async () => ({ ok: true })
  };
  const runtimeConfigCommandPort = {
    updateConfig: async (message) => ({ ok: true, message }),
    testModel: async () => ({ ok: true }),
    testWebSearch: async () => ({ ok: true }),
    testChromiumSearch: async () => ({ ok: true }),
    readChromiumSearchStatus: async () => ({ ok: true }),
    probeChromiumSearch: async () => ({ ok: true }),
    testOpenDeepResearch: async () => ({ ok: true })
  };
  const capabilities = createServerControlPlaneCapabilities({
    container: {
      get: (name) => {
        if (name === "applicationModuleCatalog") return catalog;
        if (name === "stateStore") return stateStore;
        if (name === "controlPlaneRuntimeConfigQueryPort") return runtimeConfigPort;
        if (name === "controlPlaneRuntimeConfigCommandPort") return runtimeConfigCommandPort;
        return repository;
      }
    }
  });

  const result = await capabilities[CONTROL_PLANE_MODULE_CAPABILITIES.OPERATION_RUNS].listRuns({
    sources: ["job", "wiki_lint", "financing_radar", "us_company_radar", "batch_ingest", "content_relation"]
  });

  assert.equal(result.ok, true);
  assert.deepEqual(new Set(requests.map((item) => item.name)), new Set([
    "workflow.job.status",
    "automation.wiki-lint.status",
    "automation.cn-radar.status",
    "us-company.radar.runs",
    "content-generation.batch.recent",
    "retrieval.relation.projection-tasks"
  ]));
  const evidence = await capabilities[
    CONTROL_PLANE_MODULE_CAPABILITIES.MAINTENANCE_EVIDENCE
  ].listEvidence({ entryId: "entry_1" });
  assert.equal(evidence.ok, true);
  assert.equal(evidence.events[0].id, "version:version_1");
  const usage = await capabilities[
    CONTROL_PLANE_MODULE_CAPABILITIES.TOKEN_USAGE
  ].getSummary({ days: 7 });
  assert.equal(usage.ok, true);
  assert.equal(usage.total.totalTokens, 3);
  assert.deepEqual(await capabilities[
    CONTROL_PLANE_MODULE_CAPABILITIES.RUNTIME_CONFIG_QUERY
  ].readRuntimeConfig(), { crawler: {} });
  assert.deepEqual(await capabilities[
    CONTROL_PLANE_MODULE_CAPABILITIES.RUNTIME_CONFIG_ADMIN
  ].updateConfig({ payload: { crawler: {} } }), {
    ok: true,
    message: { payload: { crawler: {} } }
  });
});
