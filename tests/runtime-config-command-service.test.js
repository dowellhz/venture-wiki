"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRuntimeConfigCommandService
} = require("../operations/runtime-config-command-service.js");

test("runtime config command updates config, refreshes affected services and records audits", async () => {
  const audits = [];
  const service = createRuntimeConfigCommandService({
    updateRuntimeConfig: async (payload) => ({ updatedKeys: Object.keys(payload) }),
    runtimeConfigQueryService: {
      readRuntimeConfig: async () => ({ crawler: { startupSites: [] } })
    },
    chromiumSearchAdminClient: {
      refreshSettings: async () => ({ ok: true, refreshed: true })
    },
    feishuLongConnectionService: {
      start: async () => ({ state: "running", status: "connected", detail: "ok" })
    },
    audit: { record: async (...args) => audits.push(args) }
  });

  const result = await service.updateConfig({
    payload: { chromiumSearch: {}, feishu: {} },
    actor: "admin"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.updatedKeys, ["chromiumSearch", "feishu"]);
  assert.equal(result.chromiumSearchRefresh.refreshed, true);
  assert.equal(result.feishuLongConnectionRefresh.status.state, "running");
  assert.deepEqual(result.config, { crawler: { startupSites: [] } });
  assert.deepEqual(audits.map(([type]) => type), [
    "connector.feishu.long_connection.refresh",
    "runtime.config.update"
  ]);
});

test("runtime config command exposes bounded connection diagnostics and fail-closed fallbacks", async () => {
  const audits = [];
  const service = createRuntimeConfigCommandService({
    modelConnectionService: {
      testModelConnection: async (role) => ({ ok: true, role }),
      testWebSearchConnection: async () => ({ ok: true, kind: "web" })
    },
    chromiumSearchAdminClient: {
      testSearch: async (query) => ({ ok: true, query }),
      getStats: async () => ({ ok: true, requests: 2 }),
      probeEngine: async (engine, query) => ({ ok: true, engine, query })
    },
    openDeepResearchClient: {
      testConnection: async () => ({ ok: true, kind: "odr" })
    },
    audit: { record: async (...args) => audits.push(args) }
  });

  assert.deepEqual(await service.testModel({ role: "qa" }), { ok: true, role: "qa" });
  assert.deepEqual(await service.testWebSearch(), { ok: true, kind: "web" });
  assert.deepEqual(await service.testChromiumSearch({ query: "Acme" }), { ok: true, query: "Acme" });
  assert.deepEqual(await service.readChromiumSearchStatus(), { ok: true, requests: 2 });
  assert.deepEqual(await service.probeChromiumSearch({
    engine: "bing", query: "Acme", actor: "admin"
  }), { ok: true, engine: "bing", query: "Acme" });
  assert.deepEqual(await service.testOpenDeepResearch(), { ok: true, kind: "odr" });
  assert.equal(audits[0][0], "chromium_search.engine.probe");

  const unavailable = createRuntimeConfigCommandService();
  assert.equal((await unavailable.testWebSearch()).ok, false);
  assert.equal((await unavailable.testChromiumSearch()).ok, false);
  assert.equal((await unavailable.readChromiumSearchStatus()).ok, false);
  assert.equal((await unavailable.probeChromiumSearch()).ok, false);
  assert.equal((await unavailable.testOpenDeepResearch()).ok, false);
  await assert.rejects(unavailable.testModel(), /model connection tester unavailable/);
});

test("runtime config command preserves failed Feishu refresh without losing saved config", async () => {
  const audits = [];
  const service = createRuntimeConfigCommandService({
    updateRuntimeConfig: async () => ({ updatedKeys: ["feishu"] }),
    runtimeConfigQueryService: { readRuntimeConfig: async () => ({ feishu: {} }) },
    feishuLongConnectionService: { start: async () => { throw new Error("offline"); } },
    audit: { record: async (...args) => audits.push(args) }
  });

  const result = await service.updateConfig({ payload: { feishu: {} }, actor: "admin" });

  assert.equal(result.ok, true);
  assert.equal(result.feishuLongConnectionRefresh.ok, false);
  assert.equal(result.feishuLongConnectionRefresh.error, "offline");
  assert.deepEqual(audits.map(([type]) => type), [
    "connector.feishu.long_connection.refresh_failed",
    "runtime.config.update"
  ]);
});
