const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/app-actions-controller.js");

test("app actions controller owns wiki navigation actions", () => {
  const calls = [];
  let currentView = "wiki";
  let directoryType = "公司";
  let level1 = "AI";
  let level2 = "模型";
  let layout = "cards";
  const graphFilter = { nodeType: "technology", key: "lwam", label: "LWAM" };
  const actions = create({
    appViewModel: {
      patchUi: (patch) => calls.push(["patchUi", patch]),
      replaceState: (state) => calls.push(["replaceState", state]),
      getLastCompanyDirectoryRoute: () => ({ level1: "AI", level2: "大模型", layout: "cards", page: 4 }),
      getLastPersonDirectoryRoute: () => ({ level1: "AI", level2: "大模型", page: 5 })
    },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: {
      setCompanyDirectoryPage: (page) => calls.push(["setCompanyDirectoryPage", page])
    },
    getCurrentView: () => currentView,
    getWikiDirectoryType: () => directoryType,
    getCompanyDirectoryLevel1: () => level1,
    getCompanyDirectoryLevel2: () => level2,
    getCompanyDirectoryLayout: () => layout,
    getResearchGraphFilter: () => graphFilter,
    selectWikiHomeRoute: () => calls.push(["selectWikiHomeRoute"]),
    selectWikiTypeRoute: (type, options) => calls.push(["selectWikiTypeRoute", type, options]),
    selectCompanyDirectoryRoute: (route) => {
      layout = route.layout || layout;
      calls.push(["selectCompanyDirectoryRoute", route]);
    },
    selectEntryRoute: (entryId, preview) => calls.push(["selectEntryRoute", entryId, preview]),
    switchView: (view) => {
      currentView = view;
      calls.push(["switchView", view]);
    },
    renderWikiRoute: () => calls.push(["renderWikiRoute"]),
    renderWikiEntryRoute: (options = {}) => calls.push(["renderWikiEntryRoute", options]),
    renderWikiDirectoryRoute: () => calls.push(["renderWikiDirectoryRoute"]),
    renderWikiDirectoryPageRoute: () => calls.push(["renderWikiDirectoryPageRoute"]),
    renderCompanyDirectoryPageRoute: () => calls.push(["renderCompanyDirectoryPageRoute"]),
    syncUrlState: (options) => calls.push(["syncUrlState", options || {}]),
    render: () => calls.push(["render"]),
    deferRender: (callback) => {
      calls.push(["deferRender"]);
      callback();
    },
    clearGlobalSearch: () => calls.push(["clearGlobalSearch"]),
    hydrateFinancingRadarStatus: () => calls.push(["hydrateRadar"])
  });

  actions.openWikiType("行业");
  actions.openWikiType("公司");
  actions.openCompanyBreadcrumb();
  actions.openPersonBreadcrumb();
  actions.openCompanyLevel2("应用");
  actions.openCompanyDirectoryList();
  actions.setCompanyDirectoryLayout("list");
  actions.openSearchResult("entry_1");
  actions.render();
  directoryType = "行业";
  actions.setDirectoryPage(3);
  actions.openResearchGraphFilter(graphFilter);

  assert.deepEqual(calls.slice(0, 4), [
    ["selectWikiTypeRoute", "行业", undefined],
    ["renderWikiRoute"],
    ["deferRender"],
    ["renderWikiDirectoryPageRoute"]
  ]);
  assert.deepEqual(calls.slice(4, 8), [
    ["selectCompanyDirectoryRoute", { page: 1 }],
    ["renderCompanyDirectoryPageRoute"],
    ["selectCompanyDirectoryRoute", { level1: "AI", level2: "大模型", layout: "cards", page: 4 }],
    ["renderWikiRoute"]
  ]);
  assert.ok(calls.some((call) => call[0] === "selectCompanyDirectoryRoute" && call[1]?.level2 === "应用"));
  assert.ok(calls.some((call) => call[0] === "clearGlobalSearch"));
  assert.ok(calls.some((call) => call[0] === "selectEntryRoute" && call[1] === "entry_1"));
  assert.ok(calls.some((call) => call[0] === "renderWikiEntryRoute"));
  assert.ok(calls.some((call) => call[0] === "setCompanyDirectoryPage" && call[1] === 1));
  assert.deepEqual(calls.at(-6), ["selectWikiTypeRoute", "行业", { page: 3, graphFilter }]);
  assert.deepEqual(calls.at(-5), ["syncUrlState", { replace: true }]);
  assert.deepEqual(calls.at(-4), ["deferRender"]);
  assert.deepEqual(calls.at(-3), ["renderWikiDirectoryPageRoute"]);
  assert.deepEqual(calls.at(-2), ["selectWikiTypeRoute", "行业", { page: 1, graphFilter }]);
  assert.deepEqual(calls.at(-1), ["renderWikiRoute"]);
});

test("industry pagination preserves the active content type", () => {
  const calls = [];
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: {
      setCompanyDirectoryPage: () => {},
      getTypeDirectoryRouteState: () => ({
        type: "行业",
        page: 1,
        pageSize: 10,
        contentType: "paper_analysis"
      })
    },
    getWikiDirectoryType: () => "行业",
    getResearchGraphFilter: () => null,
    selectWikiTypeRoute: (type, options) => calls.push(["selectWikiTypeRoute", type, options]),
    syncUrlState: (options) => calls.push(["syncUrlState", options]),
    deferRender: (callback) => callback(),
    renderWikiDirectoryPageRoute: () => calls.push(["renderWikiDirectoryPageRoute"])
  });

  actions.setDirectoryPage(2);

  assert.deepEqual(calls, [
    ["selectWikiTypeRoute", "行业", {
      page: 2,
      graphFilter: null,
      contentType: "paper_analysis"
    }],
    ["syncUrlState", { replace: true }],
    ["renderWikiDirectoryPageRoute"]
  ]);
});

test("app actions controller starts the company route immediately without repainting wiki home", () => {
  const calls = [];
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    selectCompanyDirectoryRoute: (route) => calls.push(["selectCompanyDirectoryRoute", route]),
    renderWikiRoute: () => calls.push(["renderWikiRoute"]),
    renderCompanyDirectoryPageRoute: () => calls.push(["renderCompanyDirectoryPageRoute"]),
    deferRender: (callback) => calls.push(["deferRender", callback])
  });

  actions.openTypeFilter("公司");

  assert.deepEqual(calls, [
    ["selectCompanyDirectoryRoute", { page: 1 }],
    ["renderCompanyDirectoryPageRoute"]
  ]);
  assert.equal(calls.some((call) => call[0] === "renderWikiRoute"), false);
  assert.equal(calls.some((call) => call[0] === "deferRender"), false);
});

test("app actions controller switches back to wiki when opening type filters from US radar", () => {
  const calls = [];
  let currentView = "us-radar";
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    getCurrentView: () => currentView,
    selectWikiTypeRoute: (type, route) => calls.push(["selectWikiTypeRoute", type, route]),
    switchView: (view) => {
      currentView = view;
      calls.push(["switchView", view]);
    },
    renderWikiRoute: () => calls.push(["renderWikiRoute"]),
    renderWikiDirectoryPageRoute: () => calls.push(["renderWikiDirectoryPageRoute"]),
    deferRender: (callback) => {
      calls.push(["deferRender"]);
      callback();
    }
  });

  actions.openTypeFilter("人物");

  assert.deepEqual(calls, [
    ["selectWikiTypeRoute", "人物", undefined],
    ["switchView", "wiki"],
    ["renderWikiRoute"],
    ["deferRender"],
    ["renderWikiDirectoryPageRoute"]
  ]);
});

test("app actions controller hydrates person category routes remotely", () => {
  const calls = [];
  const actions = create({
    appViewModel: {
      getLastPersonDirectoryRoute: () => ({ level1: "AI", level2: "大模型", page: 2 })
    },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    getDirectoryLevel1: () => "AI",
    selectWikiTypeRoute: (type, route) => calls.push(["selectWikiTypeRoute", type, route]),
    renderWikiRoute: () => calls.push(["renderWikiRoute"]),
    renderWikiDirectoryPageRoute: () => calls.push(["renderWikiDirectoryPageRoute"]),
    deferRender: (callback) => callback()
  });

  actions.openPersonBreadcrumb();
  actions.openPersonLevel1("医疗健康");
  actions.openPersonLevel2("大模型");

  assert.equal(calls.filter((call) => call[0] === "renderWikiDirectoryPageRoute").length, 3);
  assert.ok(calls.some((call) => call[0] === "selectWikiTypeRoute" && call[2]?.level1 === "医疗健康"));
  assert.ok(calls.some((call) => call[0] === "selectWikiTypeRoute" && call[2]?.level2 === "大模型"));
});

test("app actions controller paginates through directory-only render", () => {
  const calls = [];
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    getWikiDirectoryType: () => "公司",
    getDirectoryLevel1: () => "通用AI",
    getDirectoryLevel2: () => "应用",
    getDirectoryLayout: () => "cards",
    getCompanyDirectoryLevel1: () => "旧AI",
    getCompanyDirectoryLevel2: () => "旧分类",
    getCompanyDirectoryLayout: () => "list",
    selectCompanyDirectoryRoute: (route) => calls.push(["selectCompanyDirectoryRoute", route]),
    renderWikiRoute: () => calls.push(["renderWikiRoute"]),
    renderWikiDirectoryRoute: () => calls.push(["renderWikiDirectoryRoute"]),
    renderCompanyDirectoryPageRoute: () => calls.push(["renderCompanyDirectoryPageRoute"]),
    deferRender: (callback) => {
      calls.push(["deferRender"]);
      callback();
    }
  });

  actions.setCompanyDirectoryPage(2);

  assert.deepEqual(calls, [
    ["selectCompanyDirectoryRoute", { level1: "通用AI", level2: "应用", layout: "cards", page: 2 }],
    ["deferRender"],
    ["renderCompanyDirectoryPageRoute"]
  ]);
});

test("app actions controller hydrates company category routes through directory controller", () => {
  const calls = [];
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    getCompanyDirectoryLevel1: () => "AI 与智能化",
    selectCompanyDirectoryRoute: (route) => calls.push(["selectCompanyDirectoryRoute", route]),
    renderWikiRoute: () => calls.push(["renderWikiRoute"]),
    renderWikiDirectoryRoute: () => calls.push(["renderWikiDirectoryRoute"])
  });

  actions.openCompanyLevel1("AI 与智能化");
  actions.openCompanyLevel2("大模型");
  actions.openCompanyDirectoryList();
  actions.setCompanyDirectoryLayout("list");
  actions.openWikiType("公司");
  actions.openTypeFilter("公司");

  assert.deepEqual(calls, [
    ["selectCompanyDirectoryRoute", { level1: "AI 与智能化", page: 1 }],
    ["renderWikiDirectoryRoute"],
    ["selectCompanyDirectoryRoute", { level1: "AI 与智能化", level2: "大模型", page: 1 }],
    ["renderWikiDirectoryRoute"],
    ["selectCompanyDirectoryRoute", { layout: "list", page: 1 }],
    ["renderWikiDirectoryRoute"],
    ["selectCompanyDirectoryRoute", { level1: "AI 与智能化", level2: "", layout: "list", page: 1 }],
    ["renderWikiDirectoryRoute"],
    ["selectCompanyDirectoryRoute", { page: 1 }],
    ["renderWikiDirectoryRoute"],
    ["selectCompanyDirectoryRoute", { page: 1 }],
    ["renderWikiDirectoryRoute"]
  ]);
});

test("app actions controller opens US breadcrumb on US directory view", () => {
  const calls = [];
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    switchView: (view) => calls.push(["switchView", view]),
    hydrateUsCompanyRadarStatus: () => calls.push(["hydrateUsCompanyRadarStatus"]),
    render: () => calls.push(["render"])
  });

  actions.openUsBreadcrumb();

  assert.deepEqual(calls, [
    ["switchView", "us"],
    ["render"]
  ]);
});

test("app actions controller left US nav returns to US directory home", () => {
  const calls = [];
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    switchView: (view) => calls.push(["switchView", view]),
    hydrateUsCompanyRadarStatus: () => calls.push(["hydrateUsCompanyRadarStatus"]),
    render: () => calls.push(["render"]),
    closeUsCompanyDetail: () => calls.push(["closeUsCompanyDetail"])
  });

  actions.selectView("us");

  assert.deepEqual(calls, [
    ["switchView", "us"],
    ["closeUsCompanyDetail"]
  ]);
});

test("app actions controller closes US detail from US breadcrumb when available", () => {
  const calls = [];
  const actions = create({
    appViewModel: { patchUi: () => {}, replaceState: () => {} },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    switchView: (view) => calls.push(["switchView", view]),
    hydrateUsCompanyRadarStatus: () => calls.push(["hydrateUsCompanyRadarStatus"]),
    render: () => calls.push(["render"]),
    closeUsCompanyDetail: () => calls.push(["closeUsCompanyDetail"])
  });

  actions.openUsBreadcrumb();

  assert.deepEqual(calls, [
    ["switchView", "us"],
    ["closeUsCompanyDetail"]
  ]);
});

test("app actions controller defers entry open render", () => {
  const calls = [];
  const actions = create({
    appViewModel: {
      patchUi: () => {},
      replaceState: () => {}
    },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    selectEntryRoute: (entryId) => calls.push(["selectEntryRoute", entryId]),
    renderWikiRoute: () => calls.push(["renderWikiRoute"]),
    renderWikiEntryRoute: (options = {}) => calls.push(["renderWikiEntryRoute", options]),
    clearGlobalSearch: () => calls.push(["clearGlobalSearch"]),
    deferRender: (callback) => calls.push(["deferRender", callback])
  });

  actions.openEntry("entry_1");

  assert.deepEqual(calls.slice(0, 2), [["clearGlobalSearch"], ["selectEntryRoute", "entry_1"]]);
  assert.equal(calls[2][0], "deferRender");
  assert.equal(typeof calls[2][1], "function");
  assert.equal(calls.some((call) => call[0] === "renderWikiRoute"), false);
  calls[2][1]();
  assert.deepEqual(calls.at(-1), ["renderWikiEntryRoute", { loadingEntryTitle: "" }]);
});

test("app actions controller passes entry title to loading render only", () => {
  const calls = [];
  const actions = create({
    appViewModel: {
      patchUi: () => {},
      replaceState: () => {}
    },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    selectEntryRoute: (entryId) => calls.push(["selectEntryRoute", entryId]),
    renderWikiEntryRoute: (options = {}) => calls.push(["renderWikiEntryRoute", options]),
    clearGlobalSearch: () => calls.push(["clearGlobalSearch"]),
    deferRender: (callback) => callback()
  });

  actions.openEntry("entry_remote", "川土微");

  assert.deepEqual(calls.slice(0, 2), [
    ["clearGlobalSearch"],
    ["selectEntryRoute", "entry_remote"]
  ]);
  assert.deepEqual(calls.at(-1), ["renderWikiEntryRoute", { loadingEntryTitle: "川土微" }]);
});

test("app actions controller opens an exact retained draft in review", () => {
  const calls = [];
  const actions = create({
    appViewModel: {
      patchUi: (patch) => calls.push(["patchUi", patch]),
      replaceState: () => {}
    },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    switchView: (view) => calls.push(["switchView", view]),
    syncUrlState: (options) => calls.push(["syncUrlState", options]),
    render: () => calls.push(["render"])
  });

  actions.openOperationDraft("draft_1");
  actions.openOperationDraft("");

  assert.deepEqual(calls, [
    ["patchUi", { selectedDraftId: "draft_1" }],
    ["switchView", "review"],
    ["syncUrlState", { replace: true }],
    ["render"]
  ]);
});

test("app actions controller opens US company search result in US view", () => {
  const calls = [];
  const actions = create({
    appViewModel: {
      patchUi: () => {},
      replaceState: () => {}
    },
    stateClient: { resetLocalState: () => ({ entries: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    clearGlobalSearch: () => calls.push(["clearGlobalSearch"]),
    switchView: (view) => calls.push(["switchView", view]),
    hydrateUsCompanyRadarStatus: () => calls.push(["hydrateUsCompanyRadarStatus"]),
    openUsCompanyDetail: (companyId, options = {}) => calls.push(["openUsCompanyDetail", companyId, options]),
    render: () => calls.push(["render"])
  });

  actions.openUsCompanySearchResult("us_acme_ai", "Acme AI");

  assert.deepEqual(calls, [
    ["clearGlobalSearch"],
    ["switchView", "us"],
    ["openUsCompanyDetail", "us_acme_ai", { loadingCompanyTitle: "Acme AI" }]
  ]);
});

test("app actions controller resets local state through view model", () => {
  const calls = [];
  const actions = create({
    appViewModel: {
      replaceState: (state) => calls.push(["replaceState", state]),
      patchUi: (patch) => calls.push(["patchUi", patch])
    },
    stateClient: { resetLocalState: () => ({ entries: [], drafts: [] }) },
    wikiDirectoryViewModel: { setCompanyDirectoryPage: () => {} },
    switchView: (view) => calls.push(["switchView", view]),
    render: () => calls.push(["render"])
  });

  actions.resetSeedState();

  assert.deepEqual(calls, [
    ["replaceState", { entries: [], drafts: [] }],
    ["patchUi", { selectedEntryId: "", selectedDraftId: "", activeType: "全部", wikiDirectoryType: "", researchGraphFilter: null }],
    ["switchView", "wiki"],
    ["render"]
  ]);
});
