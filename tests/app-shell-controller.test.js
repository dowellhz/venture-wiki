const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/app-shell-controller.js");

function createBaseDeps(overrides = {}) {
  const calls = [];
  const deps = {
    $: () => null,
    $$: () => [],
    apiBase: "/",
    stateClient: {
      hydrateServerAuxiliaryBundle: async () => ({
        runtimeConfig: { model: { provider: "test" } },
        modelConfig: { provider: "fallback" },
        auditEvents: [{ type: "audit" }],
        tokenUsage: { total: 1 }
      })
    },
    appViewModel: {
      setDeferredAppRender: (value) => calls.push(["deferred", value]),
      setBackendAvailable: (value) => calls.push(["backend", value]),
      setAuditEvents: (events) => calls.push(["audit", events.length])
    },
    adminViewModel: {
      setServerInfo: () => {},
      setRuntimeConfig: (value) => calls.push(["runtime", value ? 1 : 0]),
      getRuntimeConfig: () => null,
      setModelConfig: (value) => calls.push(["model", value?.provider || ""]),
      setTokenUsage: (value) => calls.push(["token", value?.total || 0])
    },
    authViewModel: { getAuthState: () => ({ authenticated: true }) },
    reviewViewModel: { selectExistingOrClear: () => {} },
    ingestViewModel: {},
    renderSchedulerController: {
      shouldDeferAppRender: () => false,
      hasActiveDocumentSelection: () => false,
      flushDeferredAppRender: () => {}
    },
    renderAuthScreen: () => {},
    cleanupReviewUpdateLogPanel: () => {},
    saveState: () => {},
    enforceViewPermissions: () => {},
    renderNavigationPermissions: () => {},
    renderBackendStatus: () => calls.push(["backend-status"]),
    renderMetrics: () => calls.push(["metrics"]),
    renderTypeFilters: () => calls.push(["type-filters"]),
    renderGlobalSearchResults: () => {},
    renderWatchList: () => {},
    renderTokenUsage: () => calls.push(["token-usage"]),
    renderEntryDetail: () => calls.push(["entry-detail"]),
    renderDrafts: () => calls.push(["drafts"]),
    renderSources: () => {},
    renderQa: () => {},
    renderPipeline: () => {},
    renderFinancingRadar: () => {},
    renderUsCompanyDirectory: () => {},
    renderUsCompanyRadar: () => {},
    renderSystemStatus: () => {},
    renderAdmin: () => calls.push(["admin"]),
    ensureAuthUsersForCurrentView: () => {},
    isCurrentUserAdmin: () => false,
    canAccessView: () => true,
    applyRouteFromUrl: () => {},
    selectCompanyDirectoryRoute: () => {},
    syncUrlState: () => {},
    getCurrentView: () => "wiki",
    setCurrentView: () => {},
    ...overrides
  };
  return { calls, deps };
}

test("app shell auxiliary hydration does not rerender wiki directory", async () => {
  const { calls, deps } = createBaseDeps();
  const controller = create(deps);

  await controller.hydrateServerAuxiliaryState();

  assert.deepEqual(calls.filter((item) => item[0] === "entry-detail"), []);
  assert.deepEqual(calls.filter((item) => item[0] === "backend-status"), [["backend-status"]]);
  assert.deepEqual(calls.filter((item) => item[0] === "token-usage"), [["token-usage"]]);
});

test("app shell render never redirects an empty review view", () => {
  const { calls, deps } = createBaseDeps({
    getCurrentView: () => "review",
    renderDrafts: () => calls.push(["drafts"]),
    recoverEmptyReviewToLatestEntry: () => {
      throw new Error("render must not perform review navigation");
    }
  });
  const controller = create(deps);

  controller.render();

  assert.ok(calls.some(([name]) => name === "drafts"));
});

test("app shell auxiliary hydration rerenders admin view", async () => {
  const { calls, deps } = createBaseDeps({
    getCurrentView: () => "admin"
  });
  const controller = create(deps);

  await controller.hydrateServerAuxiliaryState();

  assert.equal(calls.some((item) => item[0] === "admin"), true);
});

test("app shell clears wiki filter active state when switching to US view", () => {
  const companyFilter = createClassNode({ dataset: { type: "公司" }, classNames: ["filter-chip", "active"] });
  const personFilter = createClassNode({ dataset: { type: "人物" }, classNames: ["filter-chip"] });
  const usNav = createClassNode({ dataset: { view: "us" }, classNames: ["nav-item"] });
  const reviewNav = createClassNode({ dataset: { view: "review" }, classNames: ["nav-item", "active"] });
  const wikiView = createClassNode({ id: "view-wiki", classNames: ["view", "active"] });
  const usView = createClassNode({ id: "view-us", classNames: ["view"] });
  const { deps } = createBaseDeps({
    getCurrentView: () => "us",
    $$: (selector) => {
      if (selector === ".nav-item") return [usNav, reviewNav];
      if (selector === ".filter-chip.active") return [companyFilter];
      if (selector === ".view") return [wikiView, usView];
      return [];
    }
  });
  const controller = create(deps);

  controller.updateViewShell();

  assert.equal(companyFilter.classList.contains("active"), false);
  assert.equal(personFilter.classList.contains("active"), false);
  assert.equal(usNav.classList.contains("active"), true);
  assert.equal(reviewNav.classList.contains("active"), false);
  assert.equal(wikiView.classList.contains("active"), false);
  assert.equal(usView.classList.contains("active"), true);
});

test("app shell core hydration preserves loaded detail over compact entry", async () => {
  let replacedState = null;
  const { calls, deps } = createBaseDeps({
    getState: () => ({
      entries: [{
        id: "entry_1",
        title: "现有公司",
        type: "公司",
        updatedAt: "2026-07-01T00:00:00.000Z",
        companyIntro: "已经加载的公司介绍",
        sourceIds: ["source_1"]
      }],
      sources: [{ id: "source_1", title: "来源 1" }]
    }),
    appViewModel: {
      setDeferredAppRender: (value) => calls.push(["deferred", value]),
      setBackendAvailable: (value) => calls.push(["backend", value]),
      setBackendHydrated: (value) => calls.push(["hydrated", value]),
      setAuditEvents: (events) => calls.push(["audit", events.length]),
      replaceState: (nextState) => { replacedState = nextState; },
      selectView: () => {},
      normalizeRouteView: (view) => view
    },
    stateClient: {
      hydrateTokenUsage: async () => null,
      hydrateServerAuxiliaryBundle: async () => null
    }
  });
  const controller = create(deps);

  await controller.applyServerCorePayload({
    serverInfo: { ok: true },
    state: {
      entries: [{
        id: "entry_1",
        title: "现有公司",
        type: "公司",
        updatedAt: "2026-07-01T00:00:00.000Z",
        __compact: true
      }],
      sources: []
    }
  });

  assert.equal(replacedState.entries[0].__compact, undefined);
  assert.equal(replacedState.entries[0].companyIntro, "已经加载的公司介绍");
  assert.deepEqual(replacedState.sources, [{ id: "source_1", title: "来源 1" }]);
});

test("app shell core hydration seeds first company directory page cache", async () => {
  let seeded = null;
  const { deps } = createBaseDeps({
    appViewModel: {
      setDeferredAppRender: () => {},
      setBackendAvailable: () => {},
      setBackendHydrated: () => {},
      setAuditEvents: () => {},
      replaceState: () => {},
      selectView: () => {},
      normalizeRouteView: (view) => view
    },
    wikiDirectoryViewModel: {
      setRemoteCompanyPage: (route, page) => { seeded = { route, page }; }
    },
    getWikiDirectoryType: () => "公司",
    companyDirectoryPageController: {
      normalizeCompanyPage: (page) => ({ ...page, pageEntries: page.entries || [] })
    },
    stateClient: {
      hydrateTokenUsage: async () => null,
      hydrateServerAuxiliaryBundle: async () => null
    }
  });
  const controller = create(deps);
  const companyRoot = { entries: [{ id: "company_1", title: "模型公司", type: "公司" }], total: 1 };

  await controller.applyServerCorePayload({ state: { entries: [], sources: [], directoryPages: { companyRoot } } });

  assert.deepEqual(seeded, {
    route: { type: "公司", page: 1, pageSize: 15, level1: "", level2: "", layout: "list" },
    page: { ...companyRoot, pageEntries: companyRoot.entries }
  });
});

test("app shell core hydration refreshes loading company directory after seeding page cache", async () => {
  let seeded = null;
  const { calls, deps } = createBaseDeps({
    appViewModel: {
      setDeferredAppRender: (value) => calls.push(["deferred", value]),
      setBackendAvailable: (value) => calls.push(["backend", value]),
      setBackendHydrated: (value) => calls.push(["hydrated", value]),
      setAuditEvents: (events) => calls.push(["audit", events.length]),
      replaceState: () => {},
      selectView: () => {},
      normalizeRouteView: (view) => view
    },
    wikiDirectoryViewModel: {
      setRemoteCompanyPage: (route, page) => { seeded = { route, page }; }
    },
    getWikiDirectoryType: () => "公司",
    companyDirectoryPageController: {
      normalizeCompanyPage: (page) => ({ ...page, pageEntries: page.entries || [] }),
      needsCompanyListHydration: () => true,
      renderCompanyPageRoute: async () => calls.push(["company-page-route"])
    },
    stateClient: {
      hydrateTokenUsage: async () => null,
      hydrateServerAuxiliaryBundle: async () => null
    }
  });
  const controller = create(deps);
  const companyRoot = { entries: [{ id: "company_1", title: "模型公司", type: "公司" }], total: 1 };

  await controller.applyServerCorePayload({ state: { entries: [], sources: [], directoryPages: { companyRoot } } });

  assert.equal(seeded.page.pageEntries[0].title, "模型公司");
  assert.equal(calls.some((item) => item[0] === "company-page-route"), true);
});

test("app shell core hydration loads a person deep link after the initial render", async () => {
  const { calls, deps } = createBaseDeps({
    appViewModel: {
      setDeferredAppRender: (value) => calls.push(["deferred", value]),
      setBackendAvailable: (value) => calls.push(["backend", value]),
      setBackendHydrated: (value) => calls.push(["hydrated", value]),
      setAuditEvents: (events) => calls.push(["audit", events.length]),
      replaceState: () => {},
      selectView: () => {},
      normalizeRouteView: (view) => view
    },
    getWikiDirectoryType: () => "人物",
    companyDirectoryPageController: {
      normalizeCompanyPage: (page) => ({ ...page, pageEntries: page.entries || [] }),
      renderDirectoryPageRoute: async () => calls.push(["directory-page-route"])
    },
    stateClient: {
      hydrateTokenUsage: async () => null,
      hydrateServerAuxiliaryBundle: async () => null
    }
  });
  const controller = create(deps);

  await controller.applyServerCorePayload({
    state: { entries: [], sources: [], directoryPages: { companyRoot: { entries: [], total: 0 } } }
  });

  assert.equal(calls.some((item) => item[0] === "directory-page-route"), true);
  assert.equal(calls.some((item) => item[0] === "company-page-route"), false);
});

test("app shell core hydration ignores missing seeded company directory page", async () => {
  const { deps } = createBaseDeps({
    appViewModel: {
      setDeferredAppRender: () => {},
      setBackendAvailable: () => {},
      setBackendHydrated: () => {},
      setAuditEvents: () => {},
      replaceState: () => {},
      selectView: () => {},
      normalizeRouteView: (view) => view
    },
    stateClient: {
      hydrateTokenUsage: async () => null,
      hydrateServerAuxiliaryBundle: async () => null
    }
  });
  const controller = create(deps);

  await controller.applyServerCorePayload({ state: { entries: [], sources: [] } });

  assert.ok(true);
});

test("app shell core hydration allows newer compact entry to rehydrate", async () => {
  let replacedState = null;
  const { deps } = createBaseDeps({
    getState: () => ({
      entries: [{
        id: "entry_1",
        title: "现有公司",
        type: "公司",
        updatedAt: "2026-07-01T00:00:00.000Z",
        companyIntro: "旧介绍"
      }]
    }),
    appViewModel: {
      setDeferredAppRender: () => {},
      setBackendAvailable: () => {},
      setBackendHydrated: () => {},
      setAuditEvents: () => {},
      replaceState: (nextState) => { replacedState = nextState; },
      selectView: () => {},
      normalizeRouteView: (view) => view
    },
    stateClient: {
      hydrateTokenUsage: async () => null,
      hydrateServerAuxiliaryBundle: async () => null
    }
  });
  const controller = create(deps);

  await controller.applyServerCorePayload({
    state: {
      entries: [{
        id: "entry_1",
        title: "现有公司",
        type: "公司",
        updatedAt: "2026-07-02T00:00:00.000Z",
        __compact: true
      }]
    }
  });

  assert.equal(replacedState.entries[0].__compact, true);
  assert.equal(replacedState.entries[0].companyIntro, undefined);
});

function createClassNode({ id = "", dataset = {}, classNames = [] } = {}) {
  const classes = new Set(classNames);
  return {
    id,
    dataset,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        if (force) classes.add(name);
        else classes.delete(name);
        return classes.has(name);
      }
    }
  };
}

test("initial radar view loads auxiliary requests only once and refreshes on next navigation", async () => {
  let requests = 0;
  const { deps } = createBaseDeps({
    getCurrentView: () => "radar",
    hydrateServerAuxiliaryState: async () => { requests++; }
  });
  deps.appViewModel.selectView = () => {};
  deps.appViewModel.setBackendHydrated = () => {};
  const controller = create(deps);
  await controller.applyServerCorePayload({});
  assert.equal(requests, 1);
  controller.switchView("radar");
  assert.equal(requests, 2);
});
