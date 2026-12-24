const assert = require("node:assert/strict");
const test = require("node:test");

const bootComposition = require("../frontend/app-runtime-boot-composition.js");
const runtimeComposition = require("../frontend/app-runtime-composition.js");

function fn(name, calls) {
  return (...args) => {
    calls.push([name, args]);
    return undefined;
  };
}

function createDelegates(calls) {
  return new Proxy({}, {
    get: (_target, prop) => fn(String(prop), calls)
  });
}

test("runtime composition creates controller registries and backfills refs", () => {
  const calls = [];
  const previous = snapshotGlobals();
  global.WikiAppFeatureControllerRegistry = {
    create: (deps) => {
      calls.push(["feature", deps]);
      return {
        appStateSyncController: { id: "state-sync" },
        renderBreadcrumb: () => "",
        navIcon: () => "",
        utilityIcon: () => "",
        categoryIcon: () => "",
        entrySourceTypeLabel: () => "",
        formatSourceTimestamp: () => "",
        shortenCitationUrl: () => "",
        browserFileDownloadUrl: () => "",
        syncCompanyIntroSection: () => {},
        summarizeCompanyIntroSection: () => "",
        globalSearchController: { id: "global-search" },
        adminViewModel: {},
        authViewModel: {},
        qaViewModel: {},
        appDashboardView: { renderBackendStatus: () => {} },
        usCompanyModule: {},
        userManagementDraftController: {}
      };
    }
  };
  global.WikiAppWorkflowControllerRegistry = {
    create: (deps) => {
      calls.push(["workflow", deps]);
      return {
        personDirectoryModel: { id: "person-model" },
        companyDirectoryPageController: { id: "company-page" },
        companyDirectoryModel: {},
        localDraftModel: {},
        wikiDirectoryViewModel: {},
        wikiDirectoryView: {},
        ingestViewModel: {},
        createIngestPending: () => ({}),
        createRegeneratePending: () => ({}),
        createLintResearchPending: () => ({}),
        entryDetailViewModel: {},
        reviewViewModel: {},
        localDraftController: {},
        reviewActionController: {},
        batchIngestController: {}
      };
    }
  };
  global.WikiAppEntryControllerRegistry = {
    create: (deps) => {
      calls.push(["entry", deps]);
      return {
        entrySharedModel: {},
        entryVersionController: {},
        entryDetailController: {},
        appSourceController: {},
        qaController: {},
        inlineEntryEditorController: {},
        reviewRenderController: {},
        reviewInboxController: {
          removeResolvedItem: (payload) => calls.push(["removeResolvedItem", payload])
        },
        entryEditController: {},
        entryActionController: {},
        entrySourceManager: {},
        entrySourceView: {},
        entryQaView: {},
        usCompanyBridge: { id: "us-bridge" },
        appEntrySourceActionsController: { id: "source-actions" }
      };
    }
  };
  global.WikiAppSupportControllerRegistry = {
    create: (deps) => {
      calls.push(["support", deps]);
      return {
        authController: { id: "auth" },
        renderSchedulerController: {},
        backgroundJobController: {},
        ingestSupportController: {},
        adminRenderController: {},
        adminPageController: {},
        appShellSupportController: { id: "shell-support" },
        appIngestShellController: {},
        appAdminHydrationController: {}
      };
    }
  };
  global.WikiAppShellRouteControllerRegistry = {
    create: (deps) => {
      calls.push(["shell", deps]);
      return {
        ingestActionController: {},
        appShellController: { id: "shell" },
        appRouteController: {},
        appResidualActionController: {},
        entryDetailPageController: {},
        wikiRouteActionsController: {},
        appEntrySurfaceController: {}
      };
    }
  };
  global.WikiAppBootControllerRegistry = {
    create: (deps) => {
      calls.push(["boot", deps]);
      return { id: "boot" };
    }
  };

  const refs = {};
  const result = runtimeComposition.create(createContext(refs, createDelegates(calls)));

  assert.deepEqual(calls.slice(0, 6).map(([name]) => name), ["feature", "workflow", "entry", "support", "shell", "boot"]);
  assert.equal(refs.personDirectoryModel.id, "person-model");
  assert.equal(refs.usCompanyBridge.id, "us-bridge");
  assert.equal(refs.appShellController.id, "shell");
  assert.equal(result.refs.appBootControllers.id, "boot");
  assert.equal(calls.find(([name]) => name === "boot")[1].controllers.authController.id, "auth");
  calls.find(([name]) => name === "workflow")[1].onPersonDuplicateReviewResolved("person_a::person_b");
  assert.deepEqual(calls.at(-1), ["removeResolvedItem", {
    kind: "person_duplicate",
    refId: "person_a::person_b"
  }]);
  restoreGlobals(previous);
});

test("runtime boot composition wires boot helpers from context and delegates", () => {
  const calls = [];
  const refs = {
    wikiDirectoryViewModel: {},
    appShellController: {},
    authController: {},
    appRouteController: {}
  };
  const deps = bootComposition.createBootDeps(createContext(refs, createDelegates(calls)), refs, createDelegates(calls));

  assert.equal(deps.appVersion, "v0.8-js");
  assert.equal(deps.controllers.appShellController, refs.appShellController);
  deps.helpers.render();
  assert.equal(calls.at(-1)[0], "render");
});

function createContext(refs, delegates) {
  return {
    refs,
    delegates,
    query: () => null,
    queryAll: () => [],
    documentRef: {},
    windowRef: {},
    nodeFilter: {},
    requestAnimationFrameRef: () => {},
    localStorageRef: {},
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    ingestClient: {},
    wikiDirectoryClient: {},
    stateClient: {},
    uploaderCacheKey: "uploaders",
    lastUploaderKey: "last-uploader",
    authSessionHintKey: "auth",
    authCheckingMessage: "checking",
    authRequiredMessage: "required",
    appViewModel: { selectPublishedEntryRoute: () => {} },
    wikiConfig: {},
    templates: {},
    connectors: [],
    investmentFieldTaxonomy: [],
    logger: {},
    formatters: new Proxy({}, { get: () => () => "" }),
    formatAuditTime: () => "",
    dates: new Proxy({}, { get: () => () => "" }),
    getState: () => ({}),
    setState: () => {},
    getDisplayState: () => ({}),
    getUiState: () => ({}),
    setUiState: () => {},
    getCurrentView: () => "wiki",
    setCurrentView: () => {},
    getSelectedEntryId: () => "",
    setSelectedEntryId: () => {},
    getSelectedDraftId: () => "",
    setSelectedDraftId: () => {},
    getWikiDirectoryType: () => "公司",
    setWikiDirectoryType: () => {},
    getActiveEntrySourceType: () => "all",
    readDirectoryLevel1: () => "",
    readDirectoryLevel2: () => "",
    readDirectoryLayout: () => "cards",
    readCompanyDirectoryLevel1: () => "",
    readCompanyDirectoryLevel2: () => "",
    readCompanyDirectoryLayout: () => "cards",
    readResearchGraphFilter: () => null,
    canAccessView: () => true,
    alertUser: () => {},
    confirmUser: () => true,
    navigateTo: () => {}
  };
}

function snapshotGlobals() {
  return {
    WikiAppFeatureControllerRegistry: global.WikiAppFeatureControllerRegistry,
    WikiAppWorkflowControllerRegistry: global.WikiAppWorkflowControllerRegistry,
    WikiAppEntryControllerRegistry: global.WikiAppEntryControllerRegistry,
    WikiAppSupportControllerRegistry: global.WikiAppSupportControllerRegistry,
    WikiAppShellRouteControllerRegistry: global.WikiAppShellRouteControllerRegistry,
    WikiAppBootControllerRegistry: global.WikiAppBootControllerRegistry
  };
}

function restoreGlobals(previous) {
  Object.entries(previous).forEach(([key, value]) => {
    if (value === undefined) delete global[key];
    else global[key] = value;
  });
}
