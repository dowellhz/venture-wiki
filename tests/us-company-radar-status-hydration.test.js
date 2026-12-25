const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/us-company/radar-action-controller.js");

test("US radar status hydrates through US module API path", async () => {
  const requested = [];
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        requested.push(url);
        return { ok: true, candidates: [] };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({ status: { config: {} } }),
      shouldHydrate: () => true,
      beginHydration: () => {},
      applyHydratedStatus: () => {},
      failHydration: () => {}
    },
    renderUsCompanyDirectory: () => {},
    renderUsCompanyRadar: () => {},
    getCurrentView: () => "us"
  });

  await controller.hydrateUsCompanyRadarStatus({ force: true });

  assert.deepEqual(requested, ["/api/us-company/radar/status?view=page"]);
});

test("US radar status refresh preserves US company detail scroll", async () => {
  const calls = [];
  const renderState = { selectedCompanyId: "us_omen_ai", status: { config: {} } };
  const rafQueue = [];
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        calls.push(["request", url]);
        return { ok: true, candidates: [] };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => renderState,
      shouldHydrate: () => true,
      beginHydration: () => calls.push(["begin"]),
      applyHydratedStatus: () => calls.push(["apply"]),
      failHydration: () => {}
    },
    renderUsCompanyDirectory: () => calls.push(["render"]),
    renderUsCompanyRadar: () => calls.push(["radar"]),
    getCurrentView: () => "us",
    documentRef: {
      querySelector: (selector) => selector === "#usCompanyDirectoryView .wiki-article" ? { nodeType: 1 } : null
    },
    windowRef: {
      scrollY: 420,
      requestAnimationFrame: (callback) => rafQueue.push(callback),
      scrollTo: (value) => calls.push(["scrollTo", value])
    }
  });

  await controller.hydrateUsCompanyRadarStatus({ force: true });
  while (rafQueue.length) rafQueue.shift()();

  assert.deepEqual(calls, [
    ["begin"],
    ["request", "/api/us-company/radar/status?view=page"],
    ["apply"],
    ["render"],
    ["scrollTo", { top: 420, left: 0, behavior: "auto" }]
  ]);
});

test("US radar status refresh reloads selected US company detail", async () => {
  const calls = [];
  const merged = [];
  let renderState = {
    selectedCompanyId: "us_lama",
    selectedCompanyDetail: { company: { id: "us_lama" } },
    selectedCompanyLoading: false,
    status: { config: {} }
  };
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        calls.push(["request", url]);
        if (url.includes("/api/us-company/detail")) {
          return { ok: true, company: { id: "us_lama" }, entry: { id: "us_lama" }, sources: [{ id: "source_new" }] };
        }
        return { ok: true, candidates: [] };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => renderState,
      shouldHydrate: () => true,
      beginHydration: () => calls.push(["begin"]),
      applyHydratedStatus: () => calls.push(["apply-status"]),
      applyCompanyDetail: (payload) => {
        renderState = { ...renderState, selectedCompanyDetail: payload };
        calls.push(["apply-detail", payload.company.id]);
      },
      failHydration: () => {},
      failCompanyDetail: () => {}
    },
    mergeUsCompanyDetailPayload: (payload) => merged.push(payload.sources[0].id),
    renderUsCompanyDirectory: () => calls.push(["render"]),
    renderUsCompanyRadar: () => calls.push(["radar"]),
    getCurrentView: () => "us"
  });

  await controller.hydrateUsCompanyRadarStatus({ force: true });

  assert.deepEqual(merged, ["source_new"]);
  assert.deepEqual(calls, [
    ["begin"],
    ["request", "/api/us-company/radar/status?view=page"],
    ["apply-status"],
    ["request", "/api/us-company/detail?id=us_lama&view=page"],
    ["apply-detail", "us_lama"],
    ["render"]
  ]);
});

test("directory polling shares requests, preserves panel data and repaints only changes", async () => {
  const vm = require("../frontend/us-company/radar-view-model.js").create();
  const panel = { config: { enabled: true }, candidates: [] };
  vm.applyHydratedStatus(panel);
  let candidates = [{ id: "a", ingestStatus: "queued" }];
  let requests = 0;
  let renders = 0;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: { requestJson: async url => {
      assert.equal(url, "/api/us-company/radar/status?scope=activity");
      requests++;
      return { candidates };
    } },
    usCompanyRadarViewModel: vm,
    getCurrentView: () => "us",
    renderUsCompanyDirectory: () => { renders++; }
  });
  const poll = () => controller.hydrateUsCompanyRadarStatus({ activityOnly: true });
  await Promise.all([poll(), poll()]);
  assert.equal(requests, 1);
  await poll();
  assert.equal(renders, 1);
  candidates = [];
  await poll();
  assert.equal(renders, 2);
  assert.deepEqual(vm.getRenderState().directoryActivity, []);
  assert.equal(vm.getRenderState().status, panel);
});
