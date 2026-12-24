const assert = require("node:assert/strict");
const test = require("node:test");
const routeState = require("../frontend/app-directory-route-state.js");

test("directory route state mirrors generic and company alias fields", () => {
  const normalized = routeState.normalizeDirectoryUiAliases({
    companyDirectoryLevel1: "AI",
    directoryLevel2: "模型",
    companyDirectoryLayout: "list",
    directoryPage: "3"
  });

  assert.equal(normalized.directoryLevel1, "AI");
  assert.equal(normalized.companyDirectoryLevel1, "AI");
  assert.equal(normalized.directoryLevel2, "模型");
  assert.equal(normalized.companyDirectoryLevel2, "模型");
  assert.equal(normalized.directoryLayout, "list");
  assert.equal(normalized.companyDirectoryLayout, "list");
  assert.equal(normalized.directoryPage, 3);
  assert.equal(normalized.companyDirectoryPage, 3);
});

test("directory route state defaults company layout to list", () => {
  assert.equal(routeState.directoryLayout({}), "list");
  assert.deepEqual(routeState.currentCompanyDirectoryRoute({}), {
    level1: "",
    level2: "",
    layout: "list",
    page: 1
  });
});

test("directory route state restores stored company and person routes", () => {
  const ui = {
    lastCompanyDirectoryRoute: {
      level1: "生命科学",
      level2: "医疗器械",
      layout: "list",
      page: 2
    },
    lastPersonDirectoryRoute: {
      level1: "投资",
      level2: "合伙人",
      page: 4
    }
  };

  assert.deepEqual(routeState.getLastDirectoryRoute(ui, "lastCompanyDirectoryRoute", routeState.currentCompanyDirectoryRoute), {
    level1: "生命科学",
    level2: "医疗器械",
    layout: "list",
    page: 2
  });
  assert.deepEqual(routeState.getLastDirectoryRoute(ui, "lastPersonDirectoryRoute", routeState.currentPersonDirectoryRoute), {
    level1: "投资",
    level2: "合伙人",
    page: 4
  });
});
