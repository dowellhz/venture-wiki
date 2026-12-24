const assert = require("node:assert/strict");
const test = require("node:test");

const { createRuntimeConfigRoutes } = require("../routes/runtime-config-routes.js");
const { createPermissionService } = require("../auth/permission-service.js");
const { createRuntimeConfigQueryService } = require("../operations/runtime-config-query-service.js");
const { createRuntimeConfigCommandService } = require("../operations/runtime-config-command-service.js");

function createHarness(overrides = {}) {
  let payload = null;
  const calls = [];
  const runtimeConfigQueryService = overrides.runtimeConfigQueryService
    || createRuntimeConfigQueryService({
      getModelConfig: overrides.getModelConfig || (() => ({})),
      getEditableRuntimeConfig: overrides.getEditableRuntimeConfig
        || (() => ({ crawler: {}, chromiumSearch: {} })),
      getRuntimeCrawlerConfig: overrides.getRuntimeCrawlerConfig || (() => ({}))
    });
  const runtimeConfigCommandService = overrides.runtimeConfigCommandService
    || createRuntimeConfigCommandService({
      updateRuntimeConfig: overrides.updateRuntimeEnvConfig
        || (async (value) => { calls.push(["save", value]); return { updatedKeys: ["CHROMIUM_SEARCH_MAX_RESULTS"] }; }),
      runtimeConfigQueryService,
      modelConnectionService: overrides.modelConnectionService || {},
      chromiumSearchAdminClient: overrides.chromiumSearchAdminClient,
      openDeepResearchClient: overrides.openDeepResearchClient,
      feishuLongConnectionService: overrides.connectorServices?.feishuLongConnection,
      audit: { record: overrides.appendAuditEvent || (async () => {}) }
    });
  const route = createRuntimeConfigRoutes({
    json: async (_res, value) => { payload = value; },
    readBodyJson: async (req) => req.body || {},
    runtimeConfigQueryService,
    runtimeConfigCommandService,
    permissionService: createPermissionService(),
  });
  return {
    calls,
    handle: async (path, req = { method: "POST", body: {} }) => {
      await route.handle(req, {}, new URL(`http://localhost${path}`), { currentUser: { username: "admin" } });
      return payload;
    }
  };
}

test("runtime config save pushes Chromium settings to the independent service", async () => {
  const harness = createHarness({
    chromiumSearchAdminClient: {
      refreshSettings: async () => { harness.calls.push(["refresh"]); return { ok: true }; }
    }
  });
  const result = await harness.handle("/api/runtime-config", { method: "POST", body: { chromiumSearch: { maxResults: "8" } } });
  assert.equal(result.ok, true);
  assert.deepEqual(harness.calls.map(([name]) => name), ["save", "refresh"]);
  assert.deepEqual(result.chromiumSearchRefresh, { ok: true });
});

test("runtime config routes test Chromium search through its client", async () => {
  const harness = createHarness({
    chromiumSearchAdminClient: { testSearch: async (query) => ({ ok: true, query, resultCount: 3 }) }
  });
  const result = await harness.handle("/api/chromium-search-test", { method: "POST", body: { query: "Acme funding" } });
  assert.deepEqual(result, { ok: true, query: "Acme funding", resultCount: 3 });
});

test("runtime config routes expose Chromium status and controlled probes", async () => {
  const calls = [];
  const harness = createHarness({ chromiumSearchAdminClient: {
    getStats: async () => ({ ok: true, payload: { metrics: {} } }),
    probeEngine: async (engine, query) => { calls.push([engine, query]); return { ok: true, engine }; }
  } });
  const status = await harness.handle("/api/chromium-search-status", { method: "GET" });
  assert.equal(status.ok, true);
  const probe = await harness.handle("/api/chromium-search-engine-probe", { method: "POST", body: { engine: "brave", query: "Acme" } });
  assert.equal(probe.engine, "brave");
  assert.deepEqual(calls, [["brave", "Acme"]]);
});
