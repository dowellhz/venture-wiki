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

  assert.deepEqual(requested, []);
  assert.deepEqual(calls, [["view-render"]]);
});

test("obsolete overseas list requests cannot overwrite a newer page or restore a signed-out session", async () => {
  const vm = require("../frontend/us-company/radar-view-model.js").create();
  const { createUsCompanyDirectoryHydrationActions } = require("../frontend/us-company/directory-hydration-actions.js");
  const reads = [];
  const actions = createUsCompanyDirectoryHydrationActions({
    apiBase: "http://localhost", getCurrentView: () => "us", usCompanyRadarViewModel: vm,
    apiClient: { requestJson() {
      const req = Promise.withResolvers();
      reads.push(req);
      return req.promise;
    } }
  });
  const first = actions.hydrateIfNeeded();
  vm.applyDirectoryRoute({ layout: "list", page: "1" });
  await actions.hydrateIfNeeded();
  assert.equal(reads.length, 1);
  vm.setDirectoryPage(2);
  const second = actions.hydrateIfNeeded();
  reads[1].resolve({ items: [{ id: "new" }] });
  await second;
  reads[0].resolve({ items: [{ id: "old" }] });
  await first;
  assert.equal(vm.getRenderState().directoryStatus.directoryItems[0].id, "new");
  vm.setDirectoryPage(1);
  const last = actions.hydrateIfNeeded();
  vm.resetSession();
  reads[2].resolve({ items: [{ id: "late" }] });
  await last;
  assert.equal(vm.getRenderState().directoryStatus, null);
});
