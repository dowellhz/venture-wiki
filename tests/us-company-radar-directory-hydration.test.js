const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/us-company/radar-action-controller.js");

test("US directory view hydrates through lightweight directory API", async () => {
  const previousView = global.WikiUsCompanyRadarView;
  const requested = [];
  const calls = [];
  global.WikiUsCompanyRadarView = {
    renderUsCompanyDirectoryView: () => calls.push(["view-render"])
  };
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        requested.push(url);
        return {
          ok: true,
          items: [{ id: "entry:acme", publishedUsCompanyId: "us_acme", status: "published_new" }],
          total: 1,
          pagination: { page: 1, pageSize: 15, pageCount: 1 }
        };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({
        status: { config: {} },
        directoryLayout: "list",
        directoryPage: 1,
        directoryFilter: "all",
        directorySearch: "",
        directoryCategory: ""
      }),
      shouldHydrate: () => false,
      shouldHydrateDirectory: () => true,
      beginDirectoryHydration: (key) => calls.push(["begin-directory", key]),
      applyHydratedDirectory: (payload, key) => calls.push(["apply-directory", payload.items.length, key]),
      failDirectoryHydration: () => {}
    },
    renderUsCompanyDirectory: () => calls.push(["render-directory"]),
    getCurrentView: () => "us"
  });

  try {
    controller.renderUsCompanyDirectoryView({});
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    global.WikiUsCompanyRadarView = previousView;
  }

  assert.deepEqual(requested, ["/api/us-company/directory?page=1&pageSize=15"]);
  assert.deepEqual(calls, [
    ["view-render"],
    ["begin-directory", "list||1||all|paged"],
    ["apply-directory", 1, "list||1||all|paged"],
    ["render-directory"]
  ]);
});

test("US directory hydration does not refresh an already open company detail", async () => {
  const previousView = global.WikiUsCompanyRadarView;
  const requested = [];
  const calls = [];
  global.WikiUsCompanyRadarView = {
    renderUsCompanyDirectoryView: () => calls.push(["view-render"])
  };
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        requested.push(url);
        if (url.includes("/api/us-company/detail")) {
          return { ok: true, company: { id: "us_acme" }, entry: { id: "us_acme" }, sources: [] };
        }
        return {
          ok: true,
          items: [{ id: "entry:acme", publishedUsCompanyId: "us_acme", status: "published_new" }],
          total: 1,
          pagination: { page: 1, pageSize: 15, pageCount: 1 }
        };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({
        status: { config: {} },
        directoryLayout: "list",
        directoryPage: 1,
        directoryFilter: "all",
        directorySearch: "",
        directoryCategory: "",
        selectedCompanyId: "us_acme",
        selectedCompanyDetail: { company: { id: "us_acme" } },
        selectedCompanyLoading: false
      }),
      shouldHydrate: () => false,
      shouldHydrateDirectory: () => true,
      beginDirectoryHydration: (key) => calls.push(["begin-directory", key]),
      applyHydratedDirectory: (payload, key) => calls.push(["apply-directory", payload.items.length, key]),
      applyCompanyDetail: () => calls.push(["apply-detail"]),
      failDirectoryHydration: () => {},
      failCompanyDetail: () => {}
    },
    mergeUsCompanyDetailPayload: () => calls.push(["merge-detail"]),
    renderUsCompanyDirectory: () => calls.push(["render-directory"]),
    getCurrentView: () => "us"
  });

  try {
    controller.renderUsCompanyDirectoryView({});
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    global.WikiUsCompanyRadarView = previousView;
  }

  assert.deepEqual(requested, ["/api/us-company/directory?page=1&pageSize=15"]);
  assert.deepEqual(calls, [
    ["view-render"],
    ["begin-directory", "list||1||all|paged"],
    ["apply-directory", 1, "list||1||all|paged"],
    ["render-directory"]
  ]);
});
