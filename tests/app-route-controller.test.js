const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createAppViewModel,
  createRouteController
} = require("./helpers/app-route-controller-fixtures.js");

test("app route controller syncs wiki directory URL state", () => {
  const appViewModel = createAppViewModel({
    currentView: "wiki",
    selectedEntryId: "",
    selectedDraftId: "",
    wikiDirectoryType: "公司",
    directoryLevel1: "AI",
    directoryLevel2: "模型",
    directoryLayout: "list",
    directoryPage: 3,
    companyDirectoryLevel1: "旧分类",
    companyDirectoryLevel2: "旧二级",
    companyDirectoryLayout: "cards",
    companyDirectoryPage: 1
  });
  const calls = [];
  const controller = createRouteController({
    getState: () => ({ entries: [] }),
    appViewModel,
    getLocation: () => new URL("https://example.test/wiki?old=1#top"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.syncUrlState();

  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], "/wiki?old=1&view=wiki&type=%E5%85%AC%E5%8F%B8&level1=AI&level2=%E6%A8%A1%E5%9E%8B&page=3");
});

test("app route controller applies company route from URL", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki", companyDirectoryLayout: "cards", companyDirectoryPage: 1 });
  const controller = createRouteController({
    appViewModel,
    getLocation: () => new URL("https://example.test/?view=wiki&type=%E5%85%AC%E5%8F%B8&level1=AI&level2=%E5%BA%94%E7%94%A8&layout=list&page=2"),
  });

  controller.applyRouteFromUrl();

  assert.deepEqual(appViewModel.current(), {
    currentView: "wiki",
    companyDirectoryLayout: "list",
    companyDirectoryPage: 2,
    selectedDraftId: "",
    selectedEntryId: "",
    wikiDirectoryType: "公司",
    activeType: "公司",
    companyDirectoryLevel1: "AI",
    companyDirectoryLevel2: "应用"
  });
});

test("app route controller restores the exact person duplicate review target", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki", selectedDraftId: "" });
  const controller = createRouteController({
    appViewModel,
    getLocation: () => new URL("https://example.test/?view=review&draft=person_left%3A%3Aperson_right")
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().currentView, "review");
  assert.equal(appViewModel.current().selectedDraftId, "person_left::person_right");
});

test("app route controller defaults company route from URL to list layout", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki", companyDirectoryPage: 1 });
  const controller = createRouteController({
    appViewModel,
    getLocation: () => new URL("https://example.test/?view=wiki&type=%E5%85%AC%E5%8F%B8"),
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().companyDirectoryLayout, "list");
});

test("app route controller applies paginated non-company type route from URL", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki", companyDirectoryPage: 1 });
  const controller = createRouteController({
    appViewModel,
    getLocation: () => new URL("https://example.test/?view=wiki&type=%E8%A1%8C%E4%B8%9A&page=2"),
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().wikiDirectoryType, "行业");
  assert.equal(appViewModel.current().companyDirectoryPage, 2);
});

test("app route controller preserves industry graph filter in URL state", () => {
  const appViewModel = createAppViewModel({
    currentView: "wiki",
    selectedEntryId: "",
    selectedDraftId: "",
    wikiDirectoryType: "行业",
    companyDirectoryLayout: "cards",
    companyDirectoryPage: 1,
    researchGraphFilter: { nodeType: "technology", key: "latent world action model", label: "Latent World Action Model" }
  });
  const calls = [];
  const controller = createRouteController({
    appViewModel,
    getLocation: () => new URL("https://example.test/wiki"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.syncUrlState();

  assert.equal(calls[0][2], "/wiki?view=wiki&type=%E8%A1%8C%E4%B8%9A&graphNodeType=technology&graphNodeKey=latent+world+action+model&graphNodeLabel=Latent+World+Action+Model");
});

test("app route controller applies industry graph filter from URL", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki", companyDirectoryPage: 1 });
  const controller = createRouteController({
    appViewModel,
    getLocation: () => new URL("https://example.test/?view=wiki&type=%E8%A1%8C%E4%B8%9A&graphNodeType=technology&graphNodeKey=lwam&graphNodeLabel=LWAM"),
  });

  controller.applyRouteFromUrl();

  assert.deepEqual(appViewModel.current().researchGraphFilter, { nodeType: "technology", key: "lwam", label: "LWAM" });
});

test("app route controller round trips industry content type", () => {
  const appViewModel = createAppViewModel({
    currentView: "wiki",
    wikiDirectoryType: "行业",
    industryContentType: "paper_analysis",
    companyDirectoryPage: 2
  });
  const calls = [];
  const controller = createRouteController({
    appViewModel,
    getLocation: () => new URL("https://example.test/wiki"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.syncUrlState();
  assert.match(calls[0][2], /content=paper_analysis/);

  const restored = createAppViewModel({ currentView: "wiki" });
  createRouteController({
    appViewModel: restored,
    getLocation: () => new URL("https://example.test/wiki?view=wiki&type=%E8%A1%8C%E4%B8%9A&content=research_report&page=3")
  }).applyRouteFromUrl();
  assert.equal(restored.current().industryContentType, "research_report");
  assert.equal(restored.current().companyDirectoryPage, 3);
});

test("app route controller preserves deep linked entry missing from hydrated directory", () => {
  const appViewModel = createAppViewModel({
    currentView: "wiki",
    backendHydrated: true,
    wikiDirectoryType: "公司",
    activeType: "公司",
    companyDirectoryLevel1: "AI",
    companyDirectoryLevel2: "模型"
  });
  const controller = createRouteController({
    appViewModel,
    apiBase: "",
    getLocation: () => new URL("https://example.test/?view=wiki&entry=entry_pg_only&type=%E5%85%AC%E5%8F%B8"),
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().selectedEntryId, "");

  const apiController = createRouteController({
    appViewModel,
    apiBase: "/",
    getLocation: () => new URL("https://example.test/?view=wiki&entry=entry_pg_only&type=%E5%85%AC%E5%8F%B8"),
  });

  apiController.applyRouteFromUrl();

  assert.equal(appViewModel.current().selectedEntryId, "entry_pg_only");
  assert.equal(appViewModel.current().wikiDirectoryType, "公司");
  assert.equal(appViewModel.current().companyDirectoryLevel1, "");
  assert.equal(appViewModel.current().companyDirectoryLevel2, "");
});

test("app route controller selects completed company entry by aliases", () => {
  const appViewModel = createAppViewModel({ currentView: "review" });
  const selectedDrafts = [];
  const controller = createRouteController({
    getState: () => ({
      entries: [
        { id: "entry_1", type: "公司", status: "已发布", title: "蓝海智能", companyAliases: "BlueAI" }
      ]
    }),
    appViewModel,
    reviewViewModel: { selectExistingOrFirstDraft: (draftId) => selectedDrafts.push(draftId) },
    normalizeCompanyLookupName: (value) => String(value || "").trim().toLowerCase(),
    parseCompanyAliases: (value) => String(value || "").split(",").map((item) => item.trim()).filter(Boolean)
  });

  assert.equal(controller.selectCompletedEntryRoute({ draftId: "draft_1", companyName: "BlueAI" }), true);
  assert.equal(appViewModel.current().selectedEntryId, "entry_1");
  assert.deepEqual(selectedDrafts, ["draft_1"]);
});
