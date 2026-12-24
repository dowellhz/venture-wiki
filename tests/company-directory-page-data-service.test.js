const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/company-directory-page-data-service.js");

test("company directory page data service returns remote company page state", async () => {
  let storedRoute = null;
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "AI", level2: "", layout: "cards", page: 2 }),
      hasActiveCompanyListFilters: () => false,
      setRemoteCompanyPage: (route) => { storedRoute = route; }
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => ({
        ...options,
        total: 1,
        currentPage: 2,
        totalPages: 3,
        entries: [{ id: "company_1", title: "远端公司" }]
      })
    }
  });

  const state = await service.readCompanyPageState({ pageSize: 10 });

  assert.equal(state.status, "ready");
  assert.equal(state.source, "remote");
  assert.equal(state.page.pageEntries[0].title, "远端公司");
  assert.deepEqual(storedRoute, { type: "公司", page: 2, pageSize: 10, level1: "AI", level2: "", layout: "cards", stageFilters: [], categoryFilters: [] });
});

test("company directory page data service sends active filters to the remote page", async () => {
  let remoteOptions = null;
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "list", page: 1, stageFilters: ["B轮"], categoryFilters: ["AI"] }),
      setRemoteCompanyPage: () => {},
      getCurrentCompanyPage: () => ({ total: 1, currentPage: 1, totalPages: 1, pageEntries: [{ title: "本地公司" }] })
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        remoteOptions = options;
        return { total: 1, currentPage: 1, totalPages: 1, entries: [{ title: "远端筛选公司" }] };
      }
    }
  });

  const state = await service.readCompanyPageState();

  assert.deepEqual(remoteOptions.stageFilters, ["B轮"]);
  assert.deepEqual(remoteOptions.categoryFilters, ["AI"]);
  assert.equal(state.source, "remote");
  assert.equal(state.page.pageEntries[0].title, "远端筛选公司");
});

test("company directory page data service prefetches adjacent uncached pages", async () => {
  const fetchedPages = [];
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ layout: "list", page: 2 }),
      getRemoteCompanyPage: () => null,
      setRemoteCompanyPage: () => {}
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        fetchedPages.push(options.page);
        return { total: 45, currentPage: options.page, totalPages: 3, entries: [] };
      }
    }
  });

  await service.prefetchCompanyNeighborPages({ currentPage: 2, totalPages: 3 }, { pageSize: 15 });

  assert.deepEqual(fetchedPages, [1, 3]);
});

test("company directory page data service does not use empty local fallback after remote failure", async () => {
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => ({ total: 0, currentPage: 1, totalPages: 1, pageEntries: [] })
    },
    wikiDirectoryClient: {
      fetchEntries: async () => {
        throw new Error("timeout");
      }
    }
  });

  const state = await service.readCompanyPageState({ pageSize: 10 });

  assert.equal(state.status, "error");
  assert.equal(state.source, "remote");
  assert.equal(state.page, null);
});

test("company directory page data service keeps loading when remote returns no page and local page is empty", async () => {
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => ({ total: 0, currentPage: 1, totalPages: 1, pageEntries: [] })
    },
    wikiDirectoryClient: {
      fetchEntries: async () => null
    }
  });

  const state = await service.readCompanyPageState({ pageSize: 10 });

  assert.equal(state.status, "loading");
  assert.equal(state.source, "remote");
  assert.equal(state.page, null);
});

test("company directory page data service accepts an explicit empty remote company page", async () => {
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      setRemoteCompanyPage: () => {},
      getCurrentCompanyPage: () => ({ total: 3, currentPage: 1, totalPages: 1, pageEntries: [{ title: "本地公司" }] })
    },
    wikiDirectoryClient: {
      fetchEntries: async () => ({ total: 0, currentPage: 1, totalPages: 1, entries: [] })
    }
  });

  const state = await service.readCompanyPageState({ pageSize: 10 });

  assert.equal(state.status, "empty");
  assert.equal(state.source, "remote");
  assert.equal(state.page.total, 0);
  assert.deepEqual(state.page.pageEntries, []);
});

test("company directory page data service exposes cached company page synchronously", () => {
  let cacheRoute = null;
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getRemoteCompanyPage: (options) => {
        cacheRoute = options.route;
        return { total: 1, currentPage: 1, totalPages: 1, pageEntries: [{ title: "缓存公司" }] };
      }
    }
  });

  const state = service.readCachedCompanyPageState({ pageSize: 10 });

  assert.equal(state.status, "ready");
  assert.equal(state.source, "cache");
  assert.equal(state.page.pageEntries[0].title, "缓存公司");
  assert.deepEqual(cacheRoute, { type: "公司", page: 1, pageSize: 10, level1: "", level2: "", layout: "list", stageFilters: [], categoryFilters: [] });
});

test("company directory page data service exposes local initial company page synchronously", () => {
  const service = create({
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getRemoteCompanyPage: () => null,
      getCurrentCompanyPage: () => ({
        total: 2,
        currentPage: 1,
        totalPages: 1,
        pageEntries: [{ title: "本地首屏公司" }]
      })
    }
  });

  const state = service.readInitialCompanyPageState({ pageSize: 10 });

  assert.equal(state.status, "ready");
  assert.equal(state.source, "local-initial");
  assert.equal(state.page.pageEntries[0].title, "本地首屏公司");
});

test("company directory page data service returns remote generic type page state", async () => {
  let remoteOptions = null;
  const service = create({
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({ type: "速递", page: 1, pageSize: 10 }),
      setRemoteTypePage: () => {}
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        remoteOptions = options;
        return { total: 1, currentPage: 1, totalPages: 1, entries: [{ id: "brief_1", title: "速递一" }] };
      }
    }
  });

  const state = await service.readTypePageState("速递");

  assert.equal(state.status, "ready");
  assert.deepEqual(remoteOptions, { type: "速递", page: 1, pageSize: 10, graphNodeType: "", graphKey: "", graphLabel: "" });
  assert.equal(state.page.pageEntries[0].title, "速递一");
});

test("company directory page data service does not render a local first page for a remote second-page route", () => {
  const service = create({
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({ type: "行业", page: 2, pageSize: 10, contentType: "research_report" }),
      getRemoteTypePage: () => null,
      getTypeDirectory: () => ({
        entries: [{ id: "report_1", title: "本地第一页" }]
      }),
      paginateTypeEntries: (entries) => ({
        total: entries.length,
        currentPage: 1,
        totalPages: 1,
        pageEntries: entries
      })
    },
    wikiDirectoryClient: {
      fetchEntries: async () => null
    }
  });

  const state = service.readInitialTypePageState("行业");

  assert.equal(state.status, "loading");
  assert.equal(state.source, "remote");
  assert.equal(state.route.page, 2);
  assert.equal(state.page, null);
});

test("company directory page data service rejects a mismatched local fallback after a remote page failure", async () => {
  const service = create({
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({ type: "行业", page: 2, pageSize: 10, contentType: "research_report" }),
      getTypeDirectory: () => ({
        entries: [{ id: "report_1", title: "本地第一页" }]
      }),
      paginateTypeEntries: (entries) => ({
        total: entries.length,
        currentPage: 1,
        totalPages: 1,
        pageEntries: entries
      })
    },
    wikiDirectoryClient: {
      fetchEntries: async () => {
        throw new Error("timeout");
      }
    }
  });

  const state = await service.readTypePageState("行业");

  assert.equal(state.status, "error");
  assert.equal(state.source, "remote");
  assert.equal(state.route.page, 2);
  assert.equal(state.page, null);
});

test("company directory page data service forwards person category pagination", async () => {
  let remoteOptions = null;
  const service = create({
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({
        type: "人物",
        page: 2,
        pageSize: 15,
        level1: "AI 与智能化",
        level2: "大模型"
      }),
      setRemoteTypePage: () => {}
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        remoteOptions = options;
        return { total: 16, currentPage: 2, totalPages: 2, entries: [{ id: "person_16", title: "人物十六" }] };
      }
    }
  });

  const state = await service.readTypePageState("人物");

  assert.equal(state.status, "ready");
  assert.deepEqual(remoteOptions, {
    type: "人物",
    page: 2,
    pageSize: 15,
    level1: "AI 与智能化",
    level2: "大模型",
    graphNodeType: "",
    graphKey: "",
    graphLabel: ""
  });
});

test("company directory page data service exposes cached generic type page synchronously", () => {
  let cacheRoute = null;
  const service = create({
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({ type: "速递", page: 1, pageSize: 10 }),
      getRemoteTypePage: (_type, options) => {
        cacheRoute = options.route;
        return { total: 1, currentPage: 1, totalPages: 1, pageEntries: [{ title: "缓存速递" }] };
      }
    }
  });

  const state = service.readCachedTypePageState("速递", { pageSize: 10 });

  assert.equal(state.status, "ready");
  assert.equal(state.source, "cache");
  assert.equal(state.page.pageEntries[0].title, "缓存速递");
  assert.deepEqual(cacheRoute, { type: "速递", page: 1, pageSize: 10, graphNodeType: "", graphKey: "", graphLabel: "" });
});
