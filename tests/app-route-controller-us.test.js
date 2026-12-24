const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createAppViewModel,
  createRouteController
} = require("./helpers/app-route-controller-fixtures.js");

test("app route controller preserves selected US company in URL state", () => {
  const appViewModel = createAppViewModel({ currentView: "us" });
  const calls = [];
  const controller = createRouteController({
    appViewModel,
    getUsCompanyRouteId: () => "us_omen_ai",
    getLocation: () => new URL("https://example.test/wiki?view=us"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.syncUrlState();

  assert.equal(calls[0][2], "/wiki?view=us&usCompany=us_omen_ai");
});

test("app route controller preserves US directory position in URL state", () => {
  const appViewModel = createAppViewModel({ currentView: "us" });
  const calls = [];
  const controller = createRouteController({
    appViewModel,
    getUsCompanyRouteId: () => "us_omen_ai",
    getUsDirectoryRouteState: () => ({
      directoryLayout: "list",
      directoryPage: 2,
      directoryCategory: "AI 与智能化",
      directorySearch: "Omen",
      directoryFilter: "published"
    }),
    getLocation: () => new URL("https://example.test/wiki?view=us"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.syncUrlState();

  assert.equal(calls[0][2], "/wiki?view=us&page=2&category=AI+%E4%B8%8E%E6%99%BA%E8%83%BD%E5%8C%96&q=Omen&filter=published&usCompany=us_omen_ai");
});

test("app route controller drops stale hash when route changes", () => {
  const appViewModel = createAppViewModel({ currentView: "us" });
  const calls = [];
  const controller = createRouteController({
    appViewModel,
    getUsCompanyRouteId: () => "us_omen_ai",
    getLocation: () => new URL("https://example.test/wiki?view=us#entry-company-evidence"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.syncUrlState();

  assert.equal(calls[0][2], "/wiki?view=us&usCompany=us_omen_ai");
});

test("app route controller can preserve hash for same-route updates", () => {
  const appViewModel = createAppViewModel({ currentView: "us" });
  const calls = [];
  const controller = createRouteController({
    appViewModel,
    getUsCompanyRouteId: () => "us_omen_ai",
    getLocation: () => new URL("https://example.test/wiki?view=us&usCompany=us_omen_ai#entry-company-evidence"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.syncUrlState();

  assert.equal(calls.length, 0);
});

test("app route controller restores selected US company from URL", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki" });
  const opened = [];
  const controller = createRouteController({
    appViewModel,
    openUsCompanyRoute: (companyId, options) => opened.push([companyId, options]),
    getUsCompanyRouteId: () => opened[0]?.[0] || "",
    getLocation: () => new URL("https://example.test/?view=us&usCompany=us_omen_ai")
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().currentView, "us");
  assert.deepEqual(opened, [["us_omen_ai", { syncUrl: false }]]);
});

test("app route controller restores US directory position from URL", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki" });
  const applied = [];
  const opened = [];
  const controller = createRouteController({
    appViewModel,
    applyUsDirectoryRoute: (route) => applied.push(route),
    openUsCompanyRoute: (companyId, options) => opened.push([companyId, options]),
    getUsCompanyRouteId: () => opened[0]?.[0] || "",
    getUsDirectoryRouteState: () => ({
      directoryLayout: applied[0]?.layout,
      directoryPage: Number(applied[0]?.page || 1),
      directoryCategory: applied[0]?.category,
      directorySearch: applied[0]?.q,
      directoryFilter: applied[0]?.filter
    }),
    getLocation: () => new URL("https://example.test/?view=us&layout=list&page=2&category=AI+%E4%B8%8E%E6%99%BA%E8%83%BD%E5%8C%96&q=Omen&filter=published&usCompany=us_omen_ai")
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().currentView, "us");
  assert.deepEqual(applied, [{
    layout: "list",
    page: "2",
    category: "AI 与智能化",
    q: "Omen",
    filter: "published"
  }]);
  assert.deepEqual(opened, [["us_omen_ai", { syncUrl: false }]]);
});

test("app route controller redirects legacy US entry URL to US company detail", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki" });
  const opened = [];
  const calls = [];
  const controller = createRouteController({
    getState: () => ({
      entries: [{ id: "entry_mr1ntbb7_8by1f", title: "Patronus AI", type: "公司" }],
      usCompanyEntries: [{ entryId: "entry_mr1ntbb7_8by1f", title: "Patronus AI" }]
    }),
    appViewModel,
    openUsCompanyRoute: (companyId, options) => opened.push([companyId, options]),
    getUsCompanyRouteId: () => opened[0]?.[0] || "",
    getLocation: () => new URL("https://example.test/?view=wiki&entry=entry_mr1ntbb7_8by1f&type=%E5%85%AC%E5%8F%B8"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().currentView, "us");
  assert.deepEqual(opened, [["entry_mr1ntbb7_8by1f", { syncUrl: false }]]);
  assert.equal(calls[0][2], "/?view=us&usCompany=entry_mr1ntbb7_8by1f");
});

test("app route controller redirects US company id before US entries hydrate", () => {
  const appViewModel = createAppViewModel({ currentView: "wiki" });
  const opened = [];
  const calls = [];
  const controller = createRouteController({
    getState: () => ({ entries: [], usCompanyEntries: [] }),
    appViewModel,
    openUsCompanyRoute: (companyId, options) => opened.push([companyId, options]),
    getUsCompanyRouteId: () => opened[0]?.[0] || "",
    getLocation: () => new URL("https://example.test/?view=wiki&entry=us_company_candidate_1782946864631_i3tcc7&type=%E5%85%AC%E5%8F%B8"),
    history: { replaceState: (...args) => calls.push(args) }
  });

  controller.applyRouteFromUrl();

  assert.equal(appViewModel.current().currentView, "us");
  assert.deepEqual(opened, [["us_company_candidate_1782946864631_i3tcc7", { syncUrl: false }]]);
  assert.equal(calls[0][2], "/?view=us&usCompany=us_company_candidate_1782946864631_i3tcc7");
});
