const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createAdminControllers,
  createFinancingRadarControllers,
  createStatusControllers
} = require("../frontend/app-controller-registry.js");

test("app controller registry creates admin runtime controllers with shared view model", () => {
  const calls = [];
  const adminViewModel = {
    getRuntimeConfig: () => "runtime",
    setRuntimeConfig: () => {},
    getModelConfig: () => "model",
    setModelConfig: () => {},
    getServerInfo: () => "server",
    setServerInfo: () => {},
    getFeishuTestResult: () => "feishu",
    setFeishuTestResult: () => {},
    getModelTestResult: () => "model-test",
    setModelTestResult: () => {},
    getWebSearchTestResult: () => "web-search",
    setWebSearchTestResult: () => {}
  };
  const factories = {
    adminViewModel: {
      create: (deps) => {
        calls.push(["adminViewModel", deps]);
        return adminViewModel;
      }
    },
    runtimeConfigFormView: {
      create: (deps) => {
        calls.push(["runtimeConfigFormView", deps]);
        return { formView: true };
      }
    },
    runtimeConfigController: {
      createRuntimeConfigController: (deps) => {
        calls.push(["runtimeConfigController", deps]);
        return { runtimeController: true };
      }
    },
    adminActionController: {
      create: (deps) => {
        calls.push(["adminActionController", deps]);
        return { adminActions: true };
      }
    }
  };
  const getState = () => ({ ok: true });
  const setState = () => {};
  const renderAdmin = () => {};
  const render = () => {};

  const controllers = createAdminControllers({
    query: () => null,
    documentRef: { nodeType: 9 },
    apiBase: "http://127.0.0.1:1234",
    apiClient: { postJson: () => {} },
    stateClient: { hydrate: () => {} },
    getState,
    setState,
    cssEscape: (value) => `escaped:${value}`,
    hydrateAuditEvents: () => {},
    renderAdmin,
    render,
    normalizeCompanyTaxonomy: (value) => value,
    defaultCompanyTaxonomy: { AI: {} },
    readCompanyTaxonomyText: () => "taxonomy",
    saveState: () => {},
    hydrateWikiLintStatus: () => {},
    factories
  });

  assert.equal(controllers.adminViewModel, adminViewModel);
  assert.deepEqual(controllers.runtimeConfigController, { runtimeController: true });
  assert.deepEqual(controllers.adminActionController, { adminActions: true });
  assert.equal(calls[0][0], "adminViewModel");
  assert.equal(calls[0][1].getState, getState);
  assert.equal(calls[0][1].setState, setState);
  assert.equal(calls[1][0], "runtimeConfigFormView");
  assert.equal(calls[1][1].documentRef.nodeType, 9);
  assert.equal(calls[2][0], "runtimeConfigController");
  assert.equal(calls[2][1].getRuntimeConfig(), "runtime");
  assert.equal(calls[2][1].getModelConfig(), "model");
  assert.deepEqual(calls[2][1].runtimeConfigFormView, { formView: true });
  assert.equal(calls[2][1].renderAdmin, renderAdmin);
  assert.equal(calls[3][0], "adminActionController");
  assert.equal(calls[3][1].adminViewModel, adminViewModel);
  assert.deepEqual(calls[3][1].runtimeConfigController, { runtimeController: true });
  assert.equal(calls[3][1].render, render);
  assert.equal(calls[3][1].readCompanyTaxonomyText(), "taxonomy");
});

test("app controller registry creates financing radar controllers", () => {
  const calls = [];
  const financingRadarViewModel = { radarViewModel: true };
  const getState = () => ({ entries: [] });
  const getRuntimeConfig = () => ({ radar: {} });
  const setRuntimeConfig = () => {};
  const renderFinancingRadar = () => {};
  const controllers = createFinancingRadarControllers({
    query: () => null,
    apiBase: "http://127.0.0.1:1234",
    apiClient: { postJson: () => {} },
    stateClient: { hydrate: () => {} },
    getState,
    getRuntimeConfig,
    setRuntimeConfig,
    hydrateAuditEvents: () => {},
    renderFinancingRadar,
    readInputValue: () => "value",
    getCurrentView: () => "radar",
    factories: {
      financingRadarViewModel: {
        create: (deps) => {
          calls.push(["viewModel", deps]);
          return financingRadarViewModel;
        }
      },
      financingRadarActionController: {
        create: (deps) => {
          calls.push(["actionController", deps]);
          return { radarActions: true };
        }
      }
    }
  });

  assert.equal(controllers.financingRadarViewModel, financingRadarViewModel);
  assert.deepEqual(controllers.financingRadarActionController, { radarActions: true });
  assert.equal(calls[0][1].getState, getState);
  assert.equal(calls[0][1].getRuntimeConfig, getRuntimeConfig);
  assert.equal(calls[1][1].financingRadarViewModel, financingRadarViewModel);
  assert.equal(calls[1][1].renderFinancingRadar, renderFinancingRadar);
  assert.equal(calls[1][1].getCurrentView(), "radar");
});

test("app controller registry creates status controllers", () => {
  const calls = [];
  const statusViewModel = { statusViewModel: true };
  const nowIso = () => "2026-07-06T00:00:00.000Z";
  const controllers = createStatusControllers({
    query: () => null,
    apiBase: "http://127.0.0.1:1234",
    apiClient: { getJson: () => {} },
    nowIso,
    getAuditEvents: () => [{ id: "audit_1" }],
    getCurrentView: () => "status",
    escapeHtml: (value) => value,
    formatDisplayTimestamp: (value) => value,
    factories: {
      statusViewModel: {
        create: (deps) => {
          calls.push(["viewModel", deps]);
          return statusViewModel;
        }
      },
      statusController: {
        create: (deps) => {
          calls.push(["controller", deps]);
          return { statusController: true };
        }
      },
      statusView: { statusView: true },
      adminView: { adminView: true }
    }
  });

  assert.equal(controllers.statusViewModel, statusViewModel);
  assert.deepEqual(controllers.statusController, { statusController: true });
  assert.equal(calls[0][1].nowIso, nowIso);
  assert.equal(calls[1][1].statusViewModel, statusViewModel);
  assert.deepEqual(calls[1][1].statusView, { statusView: true });
  assert.deepEqual(calls[1][1].adminView, { adminView: true });
  assert.equal(calls[1][1].getCurrentView(), "status");
  assert.deepEqual(calls[1][1].getAuditEvents(), [{ id: "audit_1" }]);
});
