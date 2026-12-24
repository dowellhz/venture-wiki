const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../frontend/app-support-controller-registry.js");

function simpleFactory(name, calls, value = {}) {
  return {
    create: (deps) => {
      calls.push([name, deps]);
      return value;
    }
  };
}

test("app support controller registry creates auth, background, ingest and admin support", async () => {
  const calls = [];
  const factoryRoot = {
    WikiAppJobSummaryController: simpleFactory("jobSummaryController", calls, { startAuthenticatedServices: () => {} }),
    WikiAuthView: simpleFactory("authView", calls, {}),
    WikiAuthController: simpleFactory("authController", calls, {}),
    WikiAppShellSupportController: simpleFactory("appShellSupportController", calls, {}),
    WikiRenderSchedulerController: simpleFactory("renderSchedulerController", calls, {}),
    WikiBackgroundJobController: simpleFactory("backgroundJobController", calls, {}),
    WikiIngestSupportView: simpleFactory("ingestSupportView", calls, {}),
    WikiIngestSupportController: simpleFactory("ingestSupportController", calls, {}),
    WikiAppIngestShellController: simpleFactory("appIngestShellController", calls, {}),
    WikiAdminRenderController: simpleFactory("adminRenderController", calls, {}),
    WikiAppAdminPageController: simpleFactory("adminPageController", calls, {}),
    WikiAppAdminHydrationController: simpleFactory("appAdminHydrationController", calls, {})
  };
  const authViewModel = {
    getAuthState: () => ({ authenticated: true }),
    setAuthState: () => {},
    getAuthUsersHydrating: () => false,
    setAuthUsersHydrating: () => {},
    getAuthUserActionPending: () => null,
    setAuthUserActionPending: () => {},
    getAuthLogoutPending: () => false,
    setAuthLogoutPending: () => {},
    getUserManagementDraft: () => ({}),
    setUserManagementDraft: () => {}
  };
  const ingestViewModel = {
    getPending: () => null,
    patchPending: () => {},
    setBackendProgress: () => {},
    clearPending: () => {},
    buildRecoverProgressEvent: () => ({}),
    buildExpiredProgressEvent: () => ({}),
    buildPollingRetryPatch: () => ({}),
    setPendingStage: () => {}
  };

  const controllers = registry.create({
    factoryRoot,
    query: () => null,
    queryAll: () => [],
    documentRef: { hidden: false },
    localStorageRef: {},
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    stateClient: {
      hydrateAuthBootstrap: async () => ({}),
      hydrateServerCoreBundle: async () => ({ state: { entries: [{ id: "entry_1" }] } })
    },
    uploaderCacheKey: "uploaders",
    lastUploaderKey: "last",
    authSessionHintKey: "auth",
    authCheckingMessage: "checking",
    authRequiredMessage: "required",
    getState: () => ({}),
    setState: () => {},
    getUiState: () => ({}),
    setUiState: () => {},
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    appViewModel: {
      setBackendHydrated: () => {},
      getDeferredAppRender: () => false,
      setDeferredAppRender: () => {},
      setBackendAvailable: () => {}
    },
    adminViewModel: {},
    authViewModel,
    reviewViewModel: { selectExistingOrFirstDraft: () => "" },
    ingestViewModel,
    entryDetailViewModel: {
      applyLiveJobProgressEvents: () => {},
      clearLiveEntryUpdates: () => {}
    },
    appDashboardView: { renderBackendStatus: () => {} },
    userManagementDraftController: {},
    batchIngestController: { hydrateLastStatus: async () => {} },
    render: () => {},
    renderAdmin: () => {},
    renderDrafts: () => {},
    renderEntryDetailFromLiveUpdate: () => {},
    renderWikiRoute: () => {},
    switchView: () => {},
    hydrateAuthUsers: async () => {},
    hydrateServerState: async () => {},
    isCurrentUserAdmin: () => true,
    hydrateWikiLintStatus: async () => {},
    getCompanyTaxonomy: () => [],
    escapeHtml: (value) => String(value),
    cssEscape: (value) => value,
    parseTimestampMs: Number,
    nowIso: () => "now",
    connectors: [],
    logger: {}
  });

  assert.ok(controllers.authController);
  assert.ok(controllers.backgroundJobController);
  assert.ok(controllers.adminPageController);
  assert.ok(calls.some(([name]) => name === "appAdminHydrationController"));
  const backgroundDeps = calls.find(([name]) => name === "backgroundJobController")[1];
  assert.deepEqual(await backgroundDeps.refreshState(), { entries: [{ id: "entry_1" }] });
});
