const test = require("node:test");
const assert = require("node:assert/strict");

const actionFactory = require("../frontend/app-event-actions-factory.js");

function fn(name, calls) {
  return (...args) => calls.push([name, ...args]);
}

function createActions() {
  const calls = [];
  const controllers = {
    appSourceController: { openSourceArchive: fn("openSourceArchive", calls) },
    globalSearchController: {
      handleGlobalSearchInput: fn("handleGlobalSearchInput", calls),
      submitGlobalSearch: fn("submitGlobalSearch", calls)
    },
    entryEditController: {
      renderEntryEditor: fn("renderEntryEditor", calls),
      saveEntryEdit: fn("saveEntryEdit", calls),
      saveEntryInlineEdit: fn("saveEntryInlineEdit", calls)
    },
    ingestActionController: { regenerateEntry: fn("regenerateEntry", calls) },
    adminActionController: new Proxy({}, { get: (_, prop) => fn(String(prop), calls) }),
    entrySourceManager: {
      removeEntryRef: fn("removeEntryRef", calls),
      ignoreEntrySourceWarning: fn("ignoreEntrySourceWarning", calls),
      updateRegenerateButtonState: fn("updateRegenerateButtonState", calls)
    },
    entryActionController: new Proxy({}, { get: (_, prop) => fn(String(prop), calls) }),
    usCompanyBridge: new Proxy({}, { get: (_, prop) => fn(String(prop), calls) }),
    entryVersionController: new Proxy({}, { get: (_, prop) => fn(String(prop), calls) }),
    statusController: {
      refresh: fn("refresh", calls),
      cancelOperation: fn("cancelOperation", calls),
      loadOperationDetail: fn("loadOperationDetail", calls),
      setOperationFilter: fn("setOperationFilter", calls)
    },
    financingRadarActionController: new Proxy({}, { get: (_, prop) => fn(String(prop), calls) }),
    usCompanyModule: {
      saveRadarConfig: fn("saveRadarConfig", calls),
      addManualCompany: fn("addManualCompany", calls),
      runRadarAction: fn("runRadarAction", calls)
    },
    appResidualActionController: { researchWikiLintFinding: fn("researchWikiLintFinding", calls) },
    batchIngestController: {
      flushDeferredResultsRender: fn("flushDeferredResultsRender", calls),
      processBatchIngestion: fn("processBatchIngestion", calls),
      parseCompanyNames: fn("parseCompanyNames", calls)
    },
    authController: new Proxy({}, { get: (_, prop) => fn(String(prop), calls) }),
    appShellController: { flushDeferredAppRender: fn("flushDeferredAppRender", calls) },
    adminRenderController: {
      flushDeferredUserManagementRender: fn("flushDeferredUserManagementRender", calls),
      flushDeferredAdminConfigRender: fn("flushDeferredAdminConfigRender", calls)
    },
    entryDetailPageController: { flushDeferredEntryDetailRender: fn("flushDeferredEntryDetailRender", calls) },
    qaController: { ask: fn("ask", calls) },
    reviewActionController: { publish: fn("publish", calls) }
  };
  const helpers = new Proxy({}, { get: (_, prop) => fn(String(prop), calls) });
  return { actions: actionFactory.create({ controllers, helpers }), calls, controllers };
}

test("app event actions factory maps app actions to controllers and helpers", () => {
  const { actions, calls } = createActions();

  actions.appActions.openSourceArchive("source_1");
  actions.appActions.setCompanyStageFilter("growth", true);
  actions.appActions.saveRuntimeConfig();
  actions.appActions.addManualUsCompany();
  actions.appActions.flushDeferredEntryDetailRender();
  actions.appActions.loadOperationDetail("job:1");
  actions.appActions.cancelOperation("job:1");
  actions.appActions.downloadEntryPptx("entry_1");

  assert.deepEqual(calls, [
    ["openSourceArchive", "source_1"],
    ["setCompanyStageFilter", "growth", true],
    ["saveRuntimeConfig"],
    ["addManualCompany"],
    ["flushDeferredEntryDetailRender"],
    ["loadOperationDetail", "job:1"],
    ["cancelOperation", "job:1"],
    ["downloadEntryPptx", "entry_1"]
  ]);
});

test("app event actions factory returns domain action controllers", () => {
  const { actions, controllers } = createActions();

  assert.equal(actions.entryActions, controllers.entryActionController);
  assert.equal(actions.reviewActions, controllers.reviewActionController);
  assert.equal(actions.ingestActions, controllers.ingestActionController);
  assert.equal(actions.qaActions, controllers.qaController);
  assert.equal(actions.adminActions, controllers.adminActionController);
});
