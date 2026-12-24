const test = require("node:test");
const assert = require("node:assert/strict");

const routeActionsApi = require("../frontend/app-wiki-route-actions-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const controller = routeActionsApi.create({
    appRouteController: {
      renderWikiRoute: () => calls.push(["renderWikiRoute"])
    },
    companyDirectoryPageController: {
      renderDirectoryRoute: () => calls.push(["renderDirectoryRoute"]),
      renderDirectoryPageRoute: () => calls.push(["renderDirectoryPageRoute"]),
      renderCompanyPageRoute: () => {
        calls.push(["renderCompanyPageRoute"]);
        return Promise.resolve();
      }
    },
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "list", page: 2, level1: "", level2: "" })
    },
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    syncUrlState: () => calls.push(["syncUrlState"]),
    switchView: (view) => calls.push(["switchView", view]),
    render: () => calls.push(["render"]),
    renderTypeFilters: () => calls.push(["renderTypeFilters"]),
    renderEntryDetail: () => calls.push(["renderEntryDetail"]),
    sendClientLog: (event, detail) => calls.push(["log", event, detail]),
    requestAnimationFrameRef: (callback) => {
      calls.push(["schedule"]);
      callback();
    },
    ...overrides
  });
  return { controller, calls };
}

test("app wiki route actions render wiki entry route in current wiki view", () => {
  const { controller, calls } = createController();

  controller.renderWikiEntryRoute();

  assert.deepEqual(calls, [["syncUrlState"], ["renderTypeFilters"], ["renderEntryDetail"]]);
});

test("app wiki route actions sync type filter active state before partial directory renders", async () => {
  const { controller, calls } = createController();

  controller.renderWikiDirectoryRoute();
  controller.renderWikiDirectoryPageRoute();
  await controller.renderCompanyDirectoryPageRoute();

  assert.deepEqual(calls, [
    ["renderTypeFilters"],
    ["renderDirectoryRoute"],
    ["renderTypeFilters"],
    ["renderDirectoryPageRoute"],
    ["renderTypeFilters"],
    ["renderCompanyPageRoute"]
  ]);
});

test("app wiki route actions switch to wiki before rendering entry route", () => {
  const { controller, calls } = createController({ getCurrentView: () => "review" });

  controller.renderWikiEntryRoute();

  assert.deepEqual(calls, [["syncUrlState"], ["switchView", "wiki"], ["render"]]);
});

test("app wiki route actions fill company list route", () => {
  const { controller, calls } = createController();

  controller.fillCompanyListRoute();

  assert.deepEqual(calls, [
    ["schedule"],
    ["log", "company-list-fill", { page: 2, level1: "", level2: "" }],
    ["renderCompanyPageRoute"]
  ]);
});

test("app wiki route actions skips company list fill outside root list route", () => {
  const { controller, calls } = createController({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "cards", page: 1, level1: "", level2: "" })
    }
  });

  controller.fillCompanyListRouteNow();

  assert.deepEqual(calls, []);
});

test("app wiki route actions skips company list fill when current list is already hydrated", () => {
  const { controller, calls } = createController({
    companyDirectoryPageController: {
      renderDirectoryRoute: () => calls.push(["renderDirectoryRoute"]),
      renderDirectoryPageRoute: () => calls.push(["renderDirectoryPageRoute"]),
      renderCompanyPageRoute: () => calls.push(["renderCompanyPageRoute"]),
      needsCompanyListHydration: () => false
    }
  });

  controller.fillCompanyListRouteNow();

  assert.deepEqual(calls, []);
});
