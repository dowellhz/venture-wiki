"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  CONTROL_PLANE_MODULE_CAPABILITIES,
  createControlPlaneModule
} = require("../control-plane/module.js");

test("control plane module exposes a read-only system status query", async () => {
  let reads = 0;
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTROL_PLANE_MODULE_CAPABILITIES.STATUS_READER]: () => {
        reads += 1;
        return { ok: true, process: { pid: 42 } };
      }
    },
    modules: [createControlPlaneModule()]
  });

  const result = await catalog.executeContract({
    kind: "query", name: "control-plane.system-status", version: 1, message: {}
  });

  assert.equal(reads, 1);
  assert.deepEqual(result, { ok: true, process: { pid: 42 } });
  assert.deepEqual(Object.keys(catalog.getCapability(CONTROL_PLANE_MODULE_CAPABILITIES.SERVICE)), [
    "readSystemStatus"
  ]);
});

test("control plane module fails closed without its status reader", async () => {
  await assert.rejects(composeApplicationModules({
    capabilities: { [CONTROL_PLANE_MODULE_CAPABILITIES.STATUS_READER]: null },
    modules: [createControlPlaneModule()]
  }), /status reader unavailable/);
});

test("control plane module owns versioned operation run queries and cancellation", async () => {
  const calls = [];
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTROL_PLANE_MODULE_CAPABILITIES.STATUS_READER]: () => ({ ok: true }),
      [CONTROL_PLANE_MODULE_CAPABILITIES.OPERATION_RUNS]: {
        listRuns: async (message) => ({ ok: true, message }),
        getRun: async (id, options) => ({ ok: true, id, options }),
        cancelRun: async (id, context) => {
          calls.push({ id, context });
          return { ok: true, cancelled: true };
        }
      },
      [CONTROL_PLANE_MODULE_CAPABILITIES.MAINTENANCE_EVIDENCE]: {
        listEvidence: async (message) => ({ ok: true, events: [], message })
      },
      [CONTROL_PLANE_MODULE_CAPABILITIES.REVIEW_INBOX]: {
        query: async (message) => ({ ok: true, items: [], message })
      },
      [CONTROL_PLANE_MODULE_CAPABILITIES.TOKEN_USAGE]: {
        getSummary: async (message) => ({ ok: true, total: { totalTokens: 10 }, message })
      },
      [CONTROL_PLANE_MODULE_CAPABILITIES.RUNTIME_CONFIG_QUERY]: {
        readModelConfig: async () => ({ activeId: "main" }),
        readRuntimeConfig: async () => ({ crawler: {} }),
        readConsistency: async () => ({ ok: true })
      },
      [CONTROL_PLANE_MODULE_CAPABILITIES.RUNTIME_CONFIG_ADMIN]: {
        updateConfig: async (message) => ({ ok: true, message }),
        testModel: async (message) => ({ ok: true, message }),
        testWebSearch: async () => ({ ok: true, kind: "web" }),
        testChromiumSearch: async (message) => ({ ok: true, message }),
        readChromiumSearchStatus: async () => ({ ok: true, status: "ready" }),
        probeChromiumSearch: async (message) => ({ ok: true, message }),
        testOpenDeepResearch: async () => ({ ok: true, kind: "odr" })
      }
    },
    modules: [createControlPlaneModule()]
  });

  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "control-plane.operation-runs.list",
    version: 1,
    message: { sources: ["job"] }
  }), { ok: true, message: { sources: ["job"] } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "control-plane.operation-run.get",
    version: 1,
    message: { id: "job:1", options: { allowCommands: true } }
  }), { ok: true, id: "job:1", options: { allowCommands: true } });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "control-plane.operation-run.cancel",
    version: 1,
    message: { id: "job:1", context: { actor: "admin" } }
  }), { ok: true, cancelled: true });
  assert.deepEqual(calls, [{ id: "job:1", context: { actor: "admin" } }]);
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "control-plane.maintenance-evidence.list",
    version: 1,
    message: { entryId: "entry_1", limit: 20 }
  }), { ok: true, events: [], message: { entryId: "entry_1", limit: 20 } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "control-plane.review-inbox.list",
    version: 1,
    message: { kinds: "draft", limit: 10 }
  }), { ok: true, items: [], message: { kinds: "draft", limit: 10 } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "control-plane.token-usage.summary",
    version: 1,
    message: { days: 30 }
  }), { ok: true, total: { totalTokens: 10 }, message: { days: 30 } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "control-plane.model-config.get", version: 1, message: {}
  }), { activeId: "main" });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "control-plane.runtime-config.get", version: 1, message: {}
  }), { crawler: {} });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "control-plane.runtime-config.consistency", version: 1, message: {}
  }), { ok: true });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "control-plane.runtime-config.update",
    version: 1,
    message: { payload: { crawler: {} }, actor: "admin" }
  }), { ok: true, message: { payload: { crawler: {} }, actor: "admin" } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "control-plane.chromium-search.status", version: 1, message: {}
  }), { ok: true, status: "ready" });
});
