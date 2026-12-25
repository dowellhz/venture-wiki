const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/app-view-model.js");

test("app view model derives metrics and type filters from state", () => {
  let state = {
    entries: [
      { id: "entry_1", type: "公司", versions: [{ id: "v1" }], watch: true },
      { id: "entry_2", type: "行业", versions: [{ id: "v1" }, { id: "v2" }] },
      { id: "entry_3", type: "速递", versions: [] }
    ],
    drafts: [{ id: "draft_1" }],
    sources: [{ id: "source_1" }, { id: "source_2" }]
  };
  let ui = { activeType: "公司", wikiDirectoryType: "公司" };
  const vm = create({
    getState: () => state,
    setState: (next) => { state = next; },
    getUiState: () => ui,
    setUiState: (next) => { ui = next; },
    templates: { 公司: {}, 行业: {}, 速递: {} }
  });

  assert.deepEqual(vm.getMetrics(), { entries: 3, drafts: 1, sources: 2, versions: 3 });
  assert.deepEqual(vm.getTypeFilters(), [
    { type: "公司", count: 1, active: true },
    { type: "人物", count: 0, active: false },
    { type: "行业", count: 1, active: false },
    { type: "速递", count: 1, active: false }
  ]);
  assert.deepEqual(vm.getWatchEntries().map((entry) => entry.id), ["entry_1"]);
});

test("app view model hides empty policy and internal project filters", () => {
  const vm = create({
    getState: () => ({
      entries: [{ id: "entry_1", type: "公司" }]
    }),
    getUiState: () => ({ activeType: "公司", wikiDirectoryType: "公司" }),
    templates: { 公司: {}, 行业: {}, 速递: {}, 人物: {}, 政策法规: {}, 内部项目: {} }
  });

  assert.deepEqual(vm.getTypeFilters().map((item) => item.type), ["公司", "人物", "行业", "速递"]);
});

test("app view model keeps core wiki type filters before templates hydrate", () => {
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ({ activeType: "公司", wikiDirectoryType: "公司" }),
    templates: {}
  });

  assert.deepEqual(vm.getTypeFilters().map((item) => item.type), ["公司", "人物", "行业", "速递"]);
});

test("app view model counts company entries from already-filtered client state", () => {
  const vm = create({
    getState: () => ({
      entries: [
        { id: "entry_1", type: "公司" },
        { id: "entry_2", type: "公司" }
      ]
    }),
    getUiState: () => ({ activeType: "公司", wikiDirectoryType: "公司" }),
    templates: { 公司: {}, 行业: {} }
  });

  assert.equal(vm.getTypeFilters().find((item) => item.type === "公司").count, 2);
});

test("app view model uses lightweight state counts for omitted sources", () => {
  const state = {
    counts: { entries: 2, drafts: 1, sources: 337 },
    entries: [{ id: "entry_1", type: "公司" }, { id: "entry_2", type: "行业" }],
    drafts: [{ id: "draft_1" }],
    sources: []
  };
  const vm = create({
    getState: () => state,
    getUiState: () => ({ activeType: "公司", wikiDirectoryType: "公司" }),
    templates: { 公司: {}, 行业: {} }
  });

  assert.deepEqual(vm.getMetrics(), { entries: 2, drafts: 1, sources: 337, versions: 0 });
});

test("app view model uses backend type counts for type filters", () => {
  const vm = create({
    getState: () => ({
      counts: { entries: 4, byType: { 公司: 1, 行业: 1, 速递: 3 } },
      entries: [{ id: "entry_1", type: "公司" }, { id: "brief_1", type: "速递" }]
    }),
    getUiState: () => ({ activeType: "速递", wikiDirectoryType: "速递" }),
    templates: { 公司: {}, 行业: {}, 速递: {} }
  });

  assert.deepEqual(vm.getTypeFilters(), [
    { type: "公司", count: 1, active: false },
    { type: "人物", count: 0, active: false },
    { type: "行业", count: 1, active: false },
    { type: "速递", count: 3, active: true }
  ]);
});

test("app view model owns wiki route ui state", () => {
  let state = {
    entries: [
      { id: "entry_1", type: "行业" }
    ],
    drafts: [{ id: "draft_1" }]
  };
  let ui = {
    currentView: "wiki",
    selectedEntryId: "",
    selectedDraftId: "",
    activeType: "公司",
    wikiDirectoryType: "公司",
    companyDirectoryLevel1: "AI",
    companyDirectoryLevel2: "模型",
    companyDirectoryLayout: "cards",
    companyDirectoryPage: 3,
    researchGraphFilter: { nodeType: "technology", key: "ai", label: "AI" },
    activeEntrySourceType: "all"
  };
  const vm = create({
    getState: () => state,
    setState: (next) => { state = next; },
    getUiState: () => ui,
    setUiState: (next) => { ui = next; }
  });

  vm.selectEntryRoute("entry_1");
  assert.equal(ui.selectedEntryId, "entry_1");
  assert.equal(ui.wikiDirectoryType, "行业");
  assert.equal(ui.activeType, "行业");
  assert.equal(ui.directoryLevel1, "");
  assert.equal(ui.companyDirectoryLevel1, "");
  assert.equal(ui.directoryPage, 1);
  assert.equal(ui.companyDirectoryPage, 1);
  assert.equal(ui.researchGraphFilter, null);

  vm.selectCompanyDirectoryRoute({ level1: "AI", level2: "Infra", layout: "list", page: 2 });
  assert.equal(ui.selectedEntryId, "");
  assert.equal(ui.wikiDirectoryType, "公司");
  assert.equal(ui.directoryLevel1, "AI");
  assert.equal(ui.directoryLevel2, "Infra");
  assert.equal(ui.directoryLayout, "list");
  assert.equal(ui.directoryPage, 2);
  assert.equal(ui.companyDirectoryLayout, "list");
  assert.equal(ui.companyDirectoryPage, 2);

  vm.selectWikiTypeRoute("行业", { page: 3, contentType: "paper_analysis" });
  assert.equal(ui.selectedEntryId, "");
  assert.equal(ui.wikiDirectoryType, "行业");
  assert.equal(ui.directoryPage, 3);
  assert.equal(ui.companyDirectoryPage, 3);
  assert.equal(ui.industryContentType, "paper_analysis");

  vm.selectWikiHomeRoute();
  assert.equal(ui.activeType, "全部");
  assert.equal(ui.wikiDirectoryType, "");
  assert.equal(ui.industryContentType, "");

  vm.selectWikiTypeRoute("行业", { page: 1 });
  assert.equal(ui.industryContentType, "research_report");

  vm.patchUi({
    selectedEntryId: "entry_1",
    wikiDirectoryType: "公司",
    companyDirectoryLevel1: "AI",
    companyDirectoryLevel2: "模型",
    companyDirectoryPage: 4,
    researchGraphFilter: { nodeType: "topic", key: "robotics", label: "机器人" },
    activeEntrySourceType: "archive"
  });
  vm.selectWikiSearchRoute();
  assert.equal(ui.currentView, "wiki");
  assert.equal(ui.selectedEntryId, "");
  assert.equal(ui.activeType, "全部");
  assert.equal(ui.wikiDirectoryType, "");
  assert.equal(ui.companyDirectoryLevel1, "");
  assert.equal(ui.companyDirectoryLevel2, "");
  assert.equal(ui.companyDirectoryPage, 1);
  assert.equal(ui.researchGraphFilter, null);
  assert.equal(ui.activeEntrySourceType, "all");

  vm.selectPublishedEntryRoute("entry_1", "公司");
  assert.equal(ui.currentView, "wiki");
  assert.equal(ui.selectedEntryId, "entry_1");
  assert.equal(ui.wikiDirectoryType, "行业");
  assert.equal(ui.activeType, "行业");
  assert.equal(ui.companyDirectoryLevel1, "");
  assert.equal(ui.companyDirectoryLevel2, "");
  assert.equal(ui.companyDirectoryPage, 1);
  assert.equal(ui.researchGraphFilter, null);
  assert.equal(ui.activeEntrySourceType, "all");
});

test("app view model owns deferred app render flag", () => {
  const vm = create({});
  assert.equal(vm.getDeferredAppRender(), false);
  assert.equal(vm.setDeferredAppRender(true), true);
  assert.equal(vm.getDeferredAppRender(), true);
  assert.equal(vm.setDeferredAppRender(false), false);
});

test("app view model remembers company directory route before opening company detail", () => {
  let ui = {
    selectedEntryId: "",
    wikiDirectoryType: "公司",
    companyDirectoryLevel1: "AI 与智能化",
    companyDirectoryLevel2: "大模型",
    companyDirectoryLayout: "cards",
    companyDirectoryPage: 3
  };
  const vm = create({
    getState: () => ({ entries: [{ id: "company_1", type: "公司" }] }),
    getUiState: () => ui,
    setUiState: (next) => { ui = next; }
  });

  vm.selectEntryRoute("company_1");

  assert.deepEqual(vm.getLastCompanyDirectoryRoute(), {
    level1: "AI 与智能化",
    level2: "大模型",
    layout: "cards",
    page: 3
  });
  assert.equal(ui.companyDirectoryLevel1, "");
  assert.equal(ui.companyDirectoryPage, 1);
});

test("app view model remembers person directory route before opening person detail", () => {
  let ui = {
    selectedEntryId: "",
    wikiDirectoryType: "人物",
    companyDirectoryLevel1: "AI 与智能化",
    companyDirectoryLevel2: "大模型",
    companyDirectoryPage: 4
  };
  const vm = create({
    getState: () => ({ entries: [{ id: "person_1", type: "人物" }] }),
    getUiState: () => ui,
    setUiState: (next) => { ui = next; }
  });

  vm.selectEntryRoute("person_1");

  assert.deepEqual(vm.getLastPersonDirectoryRoute(), {
    level1: "AI 与智能化",
    level2: "大模型",
    page: 4
  });
  assert.equal(ui.companyDirectoryLevel1, "");
  assert.equal(ui.companyDirectoryPage, 1);
});

test("app view model can own route ui state internally", () => {
  const vm = create({
    initialUiState: { currentView: "wiki", selectedEntryId: "", companyDirectoryPage: 1 }
  });

  assert.equal(vm.getUiState().currentView, "wiki");
  assert.equal(vm.patchUi({ selectedEntryId: "entry_1", companyDirectoryPage: 3 }).selectedEntryId, "entry_1");
  assert.equal(vm.getUiState().companyDirectoryPage, 3);
  assert.equal(vm.setUiState({ currentView: "review" }).currentView, "review");
  assert.equal(vm.getUiState().selectedEntryId, "entry_1");
});

test("app view model preserves a routed draft id before drafts hydrate", () => {
  let ui = { currentView: "review", selectedDraftId: "" };
  const vm = create({
    getState: () => ({ drafts: [] }),
    getUiState: () => ui,
    setUiState: (next) => { ui = next; }
  });

  assert.equal(vm.selectDraftRoute("draft_from_inbox"), "draft_from_inbox");
  assert.equal(ui.selectedDraftId, "draft_from_inbox");
});

test("app view model owns backend status and audit events", () => {
  const vm = create({});
  assert.equal(vm.getBackendAvailable(), false);
  assert.equal(vm.getBackendHydrated(), false);
  assert.deepEqual(vm.getAuditEvents(), []);

  assert.equal(vm.setBackendAvailable(true), true);
  assert.equal(vm.setBackendHydrated(true), true);
  assert.deepEqual(vm.setAuditEvents([{ type: "test" }]), [{ type: "test" }]);
  assert.equal(vm.getBackendAvailable(), true);
  assert.equal(vm.getBackendHydrated(), true);
  assert.deepEqual(vm.getAuditEvents(), [{ type: "test" }]);
});

test("app view model accepts status route view", () => {
  const vm = create({ initialUiState: { currentView: "wiki" } });
  vm.selectView("status");
  assert.equal(vm.getUiState().currentView, "status");
});

test("app view model accepts US route view", () => {
  const vm = create({ initialUiState: { currentView: "wiki" } });
  vm.selectView("us");
  assert.equal(vm.getUiState().currentView, "us");
});

test("app view model accepts legal route view", () => {
  const vm = create({ initialUiState: { currentView: "wiki" } });
  vm.selectView("legal");
  assert.equal(vm.getUiState().currentView, "legal");
});

test("app view model clears directory filter active state outside wiki view", () => {
  const vm = create({
    getState: () => ({
      entries: [{ id: "entry_1", type: "行业" }],
      templates: { 公司: {}, 行业: {}, 速递: {} }
    }),
    getUiState: () => ({ currentView: "legal", activeType: "行业", wikiDirectoryType: "行业" })
  });

  assert.equal(vm.getTypeFilters().some((item) => item.active), false);
});

test("app view model accepts US radar route view", () => {
  const vm = create({ initialUiState: { currentView: "wiki" } });
  vm.selectView("us-radar");
  assert.equal(vm.getUiState().currentView, "us-radar");
});

test("counts stay pending instead of flashing a false zero on reader startup", () => {
  const vm = create({ getState: () => ({ __workspacePending: true }) });
  assert.equal(vm.getMetrics().drafts, "…");
  assert.equal(vm.getTypeFilters().find(item => item.type === "公司").count, "…");
});
