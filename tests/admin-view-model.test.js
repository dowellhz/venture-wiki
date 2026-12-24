const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/admin-view-model.js");

test("admin view model owns wiki lint hydration state", () => {
  let state = {
    lintFindings: [{ id: "old" }],
    lintExecutions: [],
    lintRuns: [],
    lintConfig: { mode: "trust-ai" },
    lintHealth: { ok: true }
  };
  const vm = create({
    getState: () => state,
    setState: (next) => { state = next; }
  });

  assert.equal(vm.shouldHydrateWikiLintStatus({ apiBase: "/api", currentView: "admin" }), true);
  vm.beginWikiLintStatusHydration();
  assert.equal(vm.shouldHydrateWikiLintStatus({ apiBase: "/api", currentView: "admin" }), false);
  vm.applyWikiLintStatus({
    lintFindings: [{ id: "new" }],
    lintConfig: { mode: "manual" },
    lintPage: { findings: { total: 10, limit: 1, offset: 0, hasMore: true } }
  });
  assert.deepEqual(state.lintFindings, [{ id: "new" }]);
  assert.deepEqual(state.lintConfig, { mode: "manual" });
  assert.deepEqual(state.lintPage, { findings: { total: 10, limit: 1, offset: 0, hasMore: true } });
  assert.equal(vm.shouldHydrateWikiLintStatus({ apiBase: "/api", currentView: "admin" }), false);
  vm.invalidateWikiLintStatus();
  assert.equal(vm.shouldHydrateWikiLintStatus({ apiBase: "/api", currentView: "admin" }), true);
});

test("admin view model owns taxonomy editor message", () => {
  const vm = create({});
  assert.equal(vm.getTaxonomyEditorMessage(), "");
  assert.equal(vm.setTaxonomyEditorMessage("已保存"), "已保存");
  assert.equal(vm.getTaxonomyEditorMessage(), "已保存");
});

test("admin view model owns runtime config test state", () => {
  const vm = create({});
  assert.deepEqual(vm.getModelTestResult(), { main: null, qa: null });
  assert.equal(vm.getWebSearchTestResult(), null);
  assert.equal(vm.isConfigDraftActive(), false);

  assert.deepEqual(vm.setModelTestResult({ main: { ok: true } }), { main: { ok: true } });
  assert.deepEqual(vm.getModelTestResult(), { main: { ok: true } });
  assert.deepEqual(vm.setWebSearchTestResult({ pending: true }), { pending: true });
  assert.deepEqual(vm.getWebSearchTestResult(), { pending: true });
  assert.equal(vm.setConfigDraftActive(true), true);
  assert.equal(vm.isConfigDraftActive(), true);
  assert.equal(vm.setConfigDraftActive(false), false);
});

test("admin view model owns runtime admin data state", () => {
  const vm = create({});
  const serverInfo = { ok: true, connectors: ["feishu"] };
  const modelConfig = { provider: "deepseek" };
  const runtimeConfig = { model: modelConfig };
  const tokenUsage = { total: { totalTokens: 12 } };
  const feishuTestResult = { ok: true };

  assert.equal(vm.setServerInfo(serverInfo), serverInfo);
  assert.equal(vm.getServerInfo(), serverInfo);
  assert.equal(vm.setModelConfig(modelConfig), modelConfig);
  assert.equal(vm.getModelConfig(), modelConfig);
  assert.equal(vm.setRuntimeConfig(runtimeConfig), runtimeConfig);
  assert.equal(vm.getRuntimeConfig(), runtimeConfig);
  assert.equal(vm.setTokenUsage(tokenUsage), tokenUsage);
  assert.equal(vm.getTokenUsage(), tokenUsage);
  assert.equal(vm.setFeishuTestResult(feishuTestResult), feishuTestResult);
  assert.equal(vm.getFeishuTestResult(), feishuTestResult);
});

test("admin view model owns deferred render flags", () => {
  const vm = create({});
  assert.equal(vm.getDeferredUserManagementRender(), false);
  assert.equal(vm.getDeferredAdminConfigRender(), false);

  assert.equal(vm.setDeferredUserManagementRender(true), true);
  assert.equal(vm.getDeferredUserManagementRender(), true);
  assert.equal(vm.setDeferredAdminConfigRender(true), true);
  assert.equal(vm.getDeferredAdminConfigRender(), true);
  assert.equal(vm.setDeferredUserManagementRender(false), false);
  assert.equal(vm.setDeferredAdminConfigRender(false), false);
});

test("failed lint hydration stops render-driven request loops until explicitly invalidated", () => {
  const { create } = require("../frontend/admin-view-model.js");
  const vm = create();
  vm.beginWikiLintStatusHydration();
  vm.failWikiLintStatusHydration();
  assert.equal(vm.shouldHydrateWikiLintStatus({ apiBase: "local", currentView: "admin" }), false);
  vm.invalidateWikiLintStatus();
  assert.equal(vm.shouldHydrateWikiLintStatus({ apiBase: "local", currentView: "admin" }), true);
});
