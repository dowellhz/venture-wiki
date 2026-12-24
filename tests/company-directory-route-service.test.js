const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/company-directory-route-service.js");

test("company directory route service detects company list routes", () => {
  let type = "公司";
  const service = create({
    getWikiDirectoryType: () => type,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "list", level1: "", level2: "", page: 2 })
    }
  });

  assert.equal(service.isCompanyListRoute(), true);
  assert.equal(service.isCompanyDirectoryListRoute(), true);

  type = "人物";
  assert.equal(service.isCompanyListRoute(), false);
  assert.equal(service.isCompanyDirectoryListRoute(), false);
});

test("company directory route service tracks active request keys", () => {
  let route = { layout: "list", level1: "", level2: "", page: 1 };
  const service = create({
    getWikiDirectoryType: () => "公司",
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => route
    },
    createDirectoryRouteKey: (value) => `${value.type}:${value.page}:${value.pageSize}`
  });

  const requestKey = service.beginRouteRequest("公司");
  assert.equal(service.isCurrentRouteRequest(requestKey), true);

  route = { layout: "list", level1: "", level2: "", page: 2 };
  assert.equal(service.isCurrentRouteRequest(requestKey), false);
});

test("company directory route service owns request lifecycle state", () => {
  let type = "公司";
  const service = create({
    getWikiDirectoryType: () => type,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "list", page: 1 })
    },
    createDirectoryRouteKey: (value) => `${value.type}:${value.page}`
  });

  const requestKey = service.beginRouteRequest("公司");
  assert.equal(service.getActiveRouteState().status, "loading_without_cache");
  assert.equal(service.shouldRenderLoadingShell("公司"), true);

  assert.equal(service.completeRouteRequest(requestKey, { status: "ready", source: "remote", page: { total: 1, pageEntries: [{ id: "entry_1" }] } }), true);
  assert.equal(service.getActiveRouteState().status, "ready");
  assert.equal(service.getActiveRouteState().source, "remote");
  assert.equal(service.shouldRenderLoadingShell("公司"), false);

  const staleKey = service.beginRouteRequest("公司", { hasCachedPage: true });
  assert.equal(service.getActiveRouteState().status, "refreshing_with_cache");
  assert.equal(service.shouldRenderLoadingShell("公司"), false);

  type = "速递";
  assert.equal(service.completeRouteRequest(staleKey, { status: "ready" }), false);
});

test("company directory route service preserves ready data during a refresh", () => {
  const service = create({
    getWikiDirectoryType: () => "公司",
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "list", page: 1 })
    },
    createDirectoryRouteKey: (value) => `${value.type}:${value.page}`
  });

  const first = service.beginRouteRequest("公司");
  const page = { total: 1, pageEntries: [{ title: "缓存公司" }] };
  service.completeRouteRequest(first, { status: "ready", source: "remote", page });

  service.beginRouteRequest("公司");

  assert.equal(service.getActiveRouteState().status, "refreshing_with_cache");
  assert.equal(service.getActiveRouteState().data, page);
  assert.equal(service.getActiveRouteState().page, page);
  assert.equal(service.shouldRenderLoadingShell("公司"), false);
});

test("company directory route service ignores older same-route responses", () => {
  const service = create({
    getWikiDirectoryType: () => "公司",
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "list", page: 1 })
    },
    createDirectoryRouteKey: (value) => `${value.type}:${value.page}`
  });

  const first = service.beginRouteRequest("公司");
  const second = service.beginRouteRequest("公司");

  assert.equal(service.isCurrentRouteRequest(first), false);
  assert.equal(service.isCurrentRouteRequest(second), true);
  assert.equal(service.completeRouteRequest(first, { status: "ready", source: "remote-old" }), false);
  assert.equal(service.getActiveRouteState().status, "loading_without_cache");

  assert.equal(service.completeRouteRequest(second, { status: "ready", source: "remote-new", page: { total: 1, pageEntries: [{ id: "entry_2" }] } }), true);
  assert.equal(service.getActiveRouteState().status, "ready");
  assert.equal(service.getActiveRouteState().source, "remote-new");
});

test("company directory route service detects generic type list routes", () => {
  let type = "行业研究";
  const service = create({ getWikiDirectoryType: () => type });

  assert.equal(service.isGenericTypeListRoute(), true);
  type = "公司";
  assert.equal(service.isGenericTypeListRoute(), false);
  type = "人物";
  assert.equal(service.isGenericTypeListRoute(), true);
});
