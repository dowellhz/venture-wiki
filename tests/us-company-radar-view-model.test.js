const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../frontend/us-company/radar-view-model.js");

test("US company radar view model owns directory filter state", () => {
  const vm = create();

  assert.equal(vm.getRenderState().directoryFilter, "all");
  assert.equal(vm.getRenderState().radarFilter, "active");
  assert.equal(vm.getRenderState().directorySearch, "");
  assert.equal(vm.getRenderState().radarSearch, "");
  vm.setDirectoryFilter("linked");
  assert.equal(vm.getRenderState().directoryFilter, "linked");
  vm.setDirectoryFilter("unknown");
  assert.equal(vm.getRenderState().directoryFilter, "all");
  vm.setRadarFilter("ready");
  assert.equal(vm.getRenderState().radarFilter, "ready");
  vm.setRadarFilter("bad");
  assert.equal(vm.getRenderState().radarFilter, "active");
  vm.setDirectorySearch("  Acme   AI  ");
  assert.equal(vm.getRenderState().directorySearch, "Acme AI");
  vm.setRadarSearch("Example Ventures");
  assert.equal(vm.getRenderState().radarSearch, "Example Ventures");
});

test("US company radar view model applies directory route state", () => {
  const vm = create();

  vm.applyDirectoryRoute({
    layout: "cards",
    page: "3",
    category: "AI 与智能化",
    q: "  Omen   AI ",
    filter: "published"
  });

  const state = vm.getRenderState();
  assert.equal(state.directoryLayout, "list");
  assert.equal(state.directoryPage, 3);
  assert.equal(state.directoryCategory, "AI 与智能化");
  assert.equal(state.directorySearch, "Omen AI");
  assert.equal(state.directoryFilter, "published");
});

test("US company radar view model exposes hydration resources", () => {
  const vm = create();

  vm.beginHydration();
  assert.equal(vm.getHydrationResource().status, "loading_without_cache");
  vm.applyHydratedStatus({ candidates: [], runs: [], metrics: {} });
  assert.equal(vm.getHydrationResource().status, "ready");

  vm.beginCompanyDetail("company_1");
  assert.equal(vm.getCompanyDetailResource("company_1").status, "loading_without_cache");
  vm.applyCompanyDetail({ company: { id: "company_1", name: "Acme" } });
  assert.equal(vm.getCompanyDetailResource("company_1").status, "ready");

  vm.beginCompanyDetail("company_1");
  assert.equal(vm.getCompanyDetailResource("company_1").status, "ready");
  assert.equal(vm.getRenderState().selectedCompanyLoading, false);
  assert.equal(vm.getRenderState().selectedCompanyDetail.company.name, "Acme");
});

test("US company radar view model owns directory hydration resources", () => {
  const vm = create();

  assert.equal(vm.shouldHydrateDirectory({ currentView: "us", apiBase: "http://localhost", resourceKey: "list|1" }), true);
  vm.beginDirectoryHydration("list|1");
  assert.equal(vm.getDirectoryResource("list|1").status, "loading_without_cache");
  vm.applyHydratedDirectory({
    items: [{ id: "entry:acme", publishedUsCompanyId: "us_acme", status: "published_new" }],
    total: 12,
    categoryFacets: [{ categoryText: "AI 与智能化", count: 7 }],
    pagination: { page: 1, pageSize: 10, pageCount: 2 }
  }, "list|1");

  const state = vm.getRenderState();
  assert.equal(vm.getDirectoryResource("list|1").status, "ready");
  assert.equal(state.directoryStatus.directoryItems.length, 1);
  assert.equal(state.directoryStatus.directoryTotal, 12);
  assert.equal(state.directoryStatus.directoryCategoryFacets[0].count, 7);
  assert.equal(state.directoryStatus.directoryServerPaged, true);
  assert.equal(vm.shouldHydrateDirectory({ currentView: "us", apiBase: "http://localhost", resourceKey: "list|1" }), false);
});

test("US company directory state survives radar hydration regardless of response order", () => {
  const directoryPayload = {
    items: [{ id: "entry:latest", nameEn: "Latest Updated Company", status: "published_new" }],
    total: 1,
    pagination: { page: 1, pageSize: 15, pageCount: 1 }
  };
  const radarPayload = {
    candidates: [{ id: "radar:stale", nameEn: "Stale Radar Company", status: "published_new" }],
    runs: [],
    metrics: {}
  };

  for (const responseOrder of ["directory-first", "radar-first"]) {
    const vm = create();
    if (responseOrder === "directory-first") {
      vm.beginDirectoryHydration("list|1");
      vm.applyHydratedDirectory(directoryPayload, "list|1");
      vm.applyHydratedStatus(radarPayload);
    } else {
      vm.applyHydratedStatus(radarPayload);
      vm.beginDirectoryHydration("list|1");
      vm.applyHydratedDirectory(directoryPayload, "list|1");
    }

    const state = vm.getRenderState();
    assert.equal(state.status.candidates[0].nameEn, "Stale Radar Company", responseOrder);
    assert.equal(state.directoryStatus.directoryItems[0].nameEn, "Latest Updated Company", responseOrder);
    assert.equal(state.directoryStatus.directoryTotal, 1, responseOrder);
  }
});

test("US company page reuse expires and is invalidated by refresh, changes and logout", () => {
  let now = 100;
  const vm = create({ now: () => now });
  for (const invalidate of [
    () => { now += 30001; },
    () => vm.applyActionStatus({}),
    () => vm.resetSession(),
    () => vm.beginCompanyDetail("A", { force: true })
  ]) {
    vm.beginCompanyDetail("A");
    vm.applyCompanyDetail({ company: { id: "A" } });
    vm.clearCompanyDetail();
    assert.equal(vm.beginCompanyDetail("A").selectedCompanyLoading, false);
    invalidate();
    assert.equal(vm.beginCompanyDetail("A").selectedCompanyLoading, true);
  }
});
