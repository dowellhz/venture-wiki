const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../frontend/app-shell-route-controller-registry.js");

function simpleFactory(name, calls, value = {}) {
  return {
    create: (deps) => {
      calls.push([name, deps]);
      return value;
    }
  };
}

test("app shell route controller registry creates shell and route controllers", () => {
  const calls = [];
  const factoryRoot = {
    WikiIngestActionController: simpleFactory("ingestActionController", calls, { postJsonWithNetworkRetry: () => {} }),
    WikiAppShellController: simpleFactory("appShellController", calls, { normalizeRouteView: (view) => view }),
    WikiAppRouteController: simpleFactory("appRouteController", calls, {}),
    WikiAppWikiRouteActionsController: simpleFactory("wikiRouteActionsController", calls, {}),
    WikiAppResidualActionController: simpleFactory("appResidualActionController", calls, {}),
    WikiEntryDetailPageView: simpleFactory("entryDetailPageView", calls, {}),
    WikiEntryDetailPageController: simpleFactory("entryDetailPageController", calls, {}),
    WikiAppEntrySurfaceController: simpleFactory("appEntrySurfaceController", calls, {})
  };
  const controllers = registry.create({
    factoryRoot,
    query: () => null,
    queryAll: () => [],
    documentRef: {},
    windowRef: {
      location: {},
      history: {},
      requestAnimationFrame: () => {},
      setTimeout: () => {}
    },
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    ingestClient: {},
    stateClient: {},
    getState: () => ({}),
    setState: () => {},
    getDisplayState: () => ({}),
    getCurrentView: () => "wiki",
    setCurrentView: () => {},
    getSelectedEntryId: () => "",
    setSelectedEntryId: () => {},
    getWikiDirectoryType: () => "公司",
    setWikiDirectoryType: () => {},
    appViewModel: { selectEntryRoute: () => {}, selectWikiTypeRoute: () => {} },
    adminViewModel: {},
    authViewModel: {},
    reviewViewModel: {},
    ingestViewModel: {},
    entryDetailViewModel: { clearSourceDirty: () => {} },
    renderSchedulerController: {},
    authController: { renderAuthScreen: () => {} },
    batchIngestController: {},
    backgroundJobController: { poll: () => {} },
    localDraftController: { createDraftFromMaterial: () => {} },
    entryActionController: { runPersonEnrichment: () => {} },
    entryDetailController: {
      hydrateEntryDetail: () => {},
      restoreCachedEntryDetail: () => {},
      ensureEntryDetailHydrated: () => {}
    },
    entrySharedModel: { isReadOnlyResearchReport: () => false },
    entrySourceView: { renderEntryReferences: () => "" },
    entryQaView: {
      captureEntryQaFocus: () => {},
      captureEntryQaScroll: () => {},
      restoreEntryQaScroll: () => {},
      restoreEntryQaFocus: () => {}
    },
    companyDirectoryPageController: { id: "company-page" },
    wikiDirectoryViewModel: { id: "wiki-directory" },
    wikiDirectoryView: {
      renderTypeDirectory: () => "",
      renderWikiHomeDirectory: () => ""
    },
    globalSearchController: {
      renderGlobalSearchMain: () => "",
      hasSubmittedSearch: () => false,
      renderGlobalSearchResults: () => "",
      clearGlobalSearch: () => {}
    },
    usCompanyModule: {
      viewModel: { getRenderState: () => ({ selectedCompanyId: "" }) },
      openCompanyDetail: () => {},
      closeCompanyDetail: () => {}
    },
    appDashboardView: {
      renderBackendStatus: () => {},
      renderMetrics: () => {},
      renderTypeFilters: () => {},
      renderWatchList: () => {},
      renderTokenUsage: () => {}
    },
    adminRenderController: { shouldPreserveRuntimeConfigDraft: () => false },
    appSourceController: { renderSources: () => "" },
    statusController: { render: () => "" },
    createIngestPending: () => {},
    createRegeneratePending: () => {},
    createLintResearchPending: () => {},
    setIngestPendingStage: () => {},
    failIngestPending: () => {},
    rememberUploader: () => {},
    syncIngestForms: () => {},
    selectedIndustryResearchTemplate: () => "",
    industryResearchTemplateLabel: () => "",
    normalizeCompanyLookupName: (value) => value,
    parseCompanyAliases: () => [],
    selectCompletedEntryRoute: () => {},
    commitPendingEntrySources: () => {},
    render: () => {},
    renderAdmin: () => {},
    renderEntryDetail: () => "",
    renderDrafts: () => "",
    renderQa: () => "",
    renderPipeline: () => "",
    renderFinancingRadar: () => "",
    renderUsCompanyDirectory: () => "",
    renderUsCompanyRadar: () => "",
    renderMissingEntryDetail: () => "",
    renderBreadcrumb: () => "",
    renderCurrentEntrySurface: () => "",
    switchView: () => {},
    syncUrlState: () => {},
    applyRouteFromUrl: () => {},
    selectCompanyDirectoryRoute: () => {},
    cleanupReviewUpdateLogPanel: () => {},
    saveState: () => {},
    enforceViewPermissions: () => {},
    renderNavigationPermissions: () => {},
    ensureAuthUsersForCurrentView: () => {},
    hydrateAuthUsers: async () => {},
    isCurrentUserAdmin: () => true,
    canAccessView: () => true,
    hydrateWikiLintStatus: async () => {},
    sendClientLog: () => {},
    deferRender: () => {},
    mountInlineEntryEditor: () => {},
    fillCompanyListRoute: () => {},
    id: () => "id",
    escapeHtml: (value) => String(value)
  });

  const shell = calls.find(([name]) => name === "appShellController")[1];
  assert.equal(shell.wikiDirectoryViewModel.id, "wiki-directory");
  assert.equal(shell.usDirectory.getRenderState().selectedCompanyId, "");
  assert.ok(controllers.appShellController);
  assert.ok(controllers.appRouteController);
  assert.ok(controllers.entryDetailPageController);
  assert.equal(calls.find(([name]) => name === "appShellController")[1].companyDirectoryPageController.id, "company-page");
  assert.equal(
    calls.find(([name]) => name === "wikiRouteActionsController")[1].renderTypeFilters,
    calls.find(([name]) => name === "appShellController")[1].renderTypeFilters
  );
  assert.ok(calls.some(([name]) => name === "appEntrySurfaceController"));
});
