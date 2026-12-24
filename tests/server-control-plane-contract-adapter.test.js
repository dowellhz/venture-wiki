"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createControlPlaneContractAdapter
} = require("../server/server-control-plane-contract-adapter.js");

test("Control Plane contract adapter maps operation run reads and cancellation", async () => {
  const requests = [];
  const adapter = createControlPlaneContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => {
        requests.push(request);
        return { ok: true, name: request.name, message: request.message };
      }
    }
  });

  await adapter.operationRunService.listRuns({ sources: ["job"] });
  await adapter.operationRunService.getRun("job:1", { allowCommands: true });
  await adapter.operationRunCommandService.cancelRun("job:1", { actor: "admin" });
  await adapter.maintenanceEvidenceService.listEvidence({ entryId: "entry_1", limit: 20 });
  await adapter.reviewInboxService.query({ kinds: "draft", limit: 10 });
  await adapter.tokenUsageService.getSummary({ days: 30 });
  await adapter.runtimeConfigQueryService.readModelConfig();
  await adapter.runtimeConfigQueryService.readRuntimeConfig();
  await adapter.runtimeConfigQueryService.readConsistency();
  await adapter.runtimeConfigCommandService.updateConfig({ payload: { crawler: {} }, actor: "admin" });
  await adapter.runtimeConfigCommandService.testModel({ role: "qa" });
  await adapter.runtimeConfigCommandService.testWebSearch();
  await adapter.runtimeConfigCommandService.testChromiumSearch({ query: "Acme" });
  await adapter.runtimeConfigCommandService.readChromiumSearchStatus();
  await adapter.runtimeConfigCommandService.probeChromiumSearch({ engine: "bing", query: "Acme" });
  await adapter.runtimeConfigCommandService.testOpenDeepResearch();

  assert.deepEqual(requests, [
    {
      kind: "query",
      name: "control-plane.operation-runs.list",
      version: 1,
      message: { sources: ["job"] }
    },
    {
      kind: "query",
      name: "control-plane.operation-run.get",
      version: 1,
      message: { id: "job:1", options: { allowCommands: true } }
    },
    {
      kind: "command",
      name: "control-plane.operation-run.cancel",
      version: 1,
      message: { id: "job:1", context: { actor: "admin" } }
    },
    {
      kind: "query",
      name: "control-plane.maintenance-evidence.list",
      version: 1,
      message: { entryId: "entry_1", limit: 20 }
    },
    {
      kind: "query",
      name: "control-plane.review-inbox.list",
      version: 1,
      message: { kinds: "draft", limit: 10 }
    },
    {
      kind: "query",
      name: "control-plane.token-usage.summary",
      version: 1,
      message: { days: 30 }
    },
    {
      kind: "query",
      name: "control-plane.model-config.get",
      version: 1,
      message: {}
    },
    {
      kind: "query",
      name: "control-plane.runtime-config.get",
      version: 1,
      message: {}
    },
    {
      kind: "query",
      name: "control-plane.runtime-config.consistency",
      version: 1,
      message: {}
    },
    {
      kind: "command",
      name: "control-plane.runtime-config.update",
      version: 1,
      message: { payload: { crawler: {} }, actor: "admin" }
    },
    {
      kind: "command",
      name: "control-plane.connection-test.model",
      version: 1,
      message: { role: "qa" }
    },
    {
      kind: "command",
      name: "control-plane.connection-test.web-search",
      version: 1,
      message: {}
    },
    {
      kind: "command",
      name: "control-plane.connection-test.chromium-search",
      version: 1,
      message: { query: "Acme" }
    },
    {
      kind: "query",
      name: "control-plane.chromium-search.status",
      version: 1,
      message: {}
    },
    {
      kind: "command",
      name: "control-plane.chromium-search.probe",
      version: 1,
      message: { engine: "bing", query: "Acme" }
    },
    {
      kind: "command",
      name: "control-plane.connection-test.open-deep-research",
      version: 1,
      message: {}
    }
  ]);
});

test("Control Plane contract adapter fails closed without a catalog", () => {
  assert.throws(() => createControlPlaneContractAdapter(), /catalog is required/);
});
