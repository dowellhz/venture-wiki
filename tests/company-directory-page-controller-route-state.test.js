const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
require("../frontend/company-directory-page-view.js");
const { create } = require("../frontend/company-directory-page-controller.js");

test("company directory route no longer auto-fills root company list shell", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail"></div>
    <div id="entryTrace">trace</div>
  `);
  let remoteRequested = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => ({ currentPage: 1, totalPages: 1, total: 0, pageEntries: [] })
    },
    wikiDirectoryClient: {
      fetchEntries: async () => {
        remoteRequested = true;
        return {
          currentPage: 1,
          totalPages: 1,
          total: 1,
          entries: [{ id: "company-remote", title: "远端第一页公司" }]
        };
      }
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">total ${page.total}</div>
        <div class="company-list-report" aria-label="公司条目列表">${page.pageEntries[0].title}</div>
      `
    },
    syncUrlState: () => {},
    renderTypeDirectory: () => `
      <article>
        <div class="company-list-meta">正在加载公司列表...</div>
        <div class="company-list-report" aria-label="公司条目列表">loading</div>
        <nav class="company-pagination">old</nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  const rendered = controller.renderDirectoryRoute();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(rendered, true);
  assert.equal(remoteRequested, false);
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "正在加载公司列表...");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "loading");
  assert.equal(dom.window.document.querySelector(".company-pagination").textContent, "old");
});

test("company directory route render reuses cached company page instead of loading shell", () => {
  const dom = new JSDOM(`
    <div id="entryDetail"></div>
    <div id="entryTrace">trace</div>
  `);
  let renderedState = null;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getRemoteCompanyPage: () => ({
        currentPage: 1,
        totalPages: 1,
        total: 1,
        pageEntries: [{ id: "company-cached", title: "缓存公司" }]
      })
    },
    syncUrlState: () => {},
    renderTypeDirectory: (_type, options = {}) => {
      renderedState = options.companyPageState;
      return `
        <article>
          <div class="company-list-meta">${renderedState?.page ? `total ${renderedState.page.total}` : "正在加载公司列表..."}</div>
          <div class="company-list-report" aria-label="公司条目列表">${renderedState?.page?.pageEntries?.[0]?.title || "loading"}</div>
          <nav class="company-pagination"></nav>
        </article>
      `;
    },
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  const rendered = controller.renderDirectoryRoute();

  assert.equal(rendered, true);
  assert.equal(renderedState.status, "ready");
  assert.equal(renderedState.source, "cache");
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 1");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "缓存公司");
});

test("company directory page route reuses route resource page when view-model cache missed", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <article>
        <div class="company-list-meta">正在加载公司列表...</div>
        <div class="company-list-report" aria-label="公司条目列表">正在加载公司条目</div>
        <nav class="company-pagination"></nav>
      </article>
    </div>
    <div id="entryTrace">trace</div>
  `);
  let resolveRemote;
  const remoteDone = new Promise((resolve) => {
    resolveRemote = resolve;
  });
  const cachedPage = {
    currentPage: 1,
    totalPages: 1,
    total: 1,
    pageEntries: [{ id: "company-route-cache", title: "路由缓存公司" }]
  };
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getRemoteCompanyPage: () => null,
      hasActiveCompanyListFilters: () => false,
      setRemoteCompanyPage: () => {}
    },
    companyDirectoryRouteService: {
      getRouteState: () => ({ status: "ready", source: "route-cache", data: cachedPage }),
      beginRouteRequest: () => "request-1",
      isCurrentRouteRequest: () => true,
      completeRouteRequest: () => true,
      isCompanyDirectoryListRoute: () => true
    },
    wikiDirectoryClient: {
      fetchEntries: () => remoteDone
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">total ${page.total}</div>
        <div class="company-list-report" aria-label="公司条目列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination"></nav>
      `
    },
    syncUrlState: () => {},
    renderTypeDirectory: (_type, options = {}) => `
      <article>
        <div class="company-list-meta">${options.companyPageState?.page ? `total ${options.companyPageState.page.total}` : "正在加载公司列表..."}</div>
        <div class="company-list-report" aria-label="公司条目列表">${options.companyPageState?.page?.pageEntries?.[0]?.title || "loading"}</div>
        <nav class="company-pagination"></nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  const pendingRender = controller.renderCompanyPageRoute();

  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 1");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "路由缓存公司");

  resolveRemote({ currentPage: 1, totalPages: 1, total: 1, pageEntries: [{ title: "远端公司" }] });
  assert.equal(await pendingRender, true);
});

test("company directory page route paints local initial page before remote hydration", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <article>
        <div class="company-list-meta">正在加载公司列表...</div>
        <div class="company-list-report" aria-label="公司条目列表">正在加载公司条目</div>
        <nav class="company-pagination"></nav>
      </article>
    </div>
    <div id="entryTrace">trace</div>
  `);
  let resolveRemote;
  const remoteDone = new Promise((resolve) => {
    resolveRemote = resolve;
  });
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getRemoteCompanyPage: () => null,
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => ({
        currentPage: 1,
        totalPages: 1,
        total: 2,
        pageEntries: [{ id: "company-local", title: "本地首屏公司" }]
      }),
      setRemoteCompanyPage: () => {}
    },
    wikiDirectoryClient: {
      fetchEntries: () => remoteDone
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">total ${page.total}</div>
        <div class="company-list-report" aria-label="公司条目列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination"></nav>
      `
    },
    syncUrlState: () => {},
    renderTypeDirectory: (_type, options = {}) => `
      <article>
        <div class="company-list-meta">${options.companyPageState?.page ? `total ${options.companyPageState.page.total}` : "正在加载公司列表..."}</div>
        <div class="company-list-report" aria-label="公司条目列表">${options.companyPageState?.page?.pageEntries?.[0]?.title || "loading"}</div>
        <nav class="company-pagination"></nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  const pendingRender = controller.renderCompanyPageRoute();

  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 2");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "本地首屏公司");

  resolveRemote({ currentPage: 1, totalPages: 1, total: 1, pageEntries: [{ title: "远端公司" }] });
  assert.equal(await pendingRender, true);
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 1");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "远端公司");
});

test("company directory page route renders category company list from remote page once", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail"></div>
    <div id="entryTrace">trace</div>
  `);
  let remoteOptions = null;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "AI 与智能化", level2: "", layout: "cards", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => ({ currentPage: 1, totalPages: 1, total: 0, pageEntries: [] })
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        remoteOptions = options;
        return {
          currentPage: 1,
          totalPages: 1,
          total: 1,
          entries: [{ id: "company-ai", title: "AI 分类远端公司" }]
        };
      }
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">total ${page.total}</div>
        <div class="company-list-report" aria-label="AI 公司列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination">remote</nav>
      `
    },
    syncUrlState: () => {},
    renderTypeDirectory: (_type, options = {}) => options.companyPageState?.page ? `
      <article>
        <div class="company-list-meta">total ${options.companyPageState.page.total}</div>
        <div class="company-list-report" aria-label="AI 公司列表">${options.companyPageState.page.pageEntries[0].title}</div>
        <nav class="company-pagination">remote</nav>
      </article>
    ` : `
      <article>
        <div class="company-list-meta">正在加载公司列表...</div>
        <div class="company-list-report" aria-label="AI 公司列表">正在加载公司条目</div>
        <nav class="company-pagination">old</nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  const rendered = await controller.renderCompanyPageRoute();

  assert.equal(rendered, true);
  assert.deepEqual(remoteOptions, {
    type: "公司",
    page: 1,
    pageSize: 15,
    level1: "AI 与智能化",
    level2: ""
  });
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 1");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "AI 分类远端公司");
  assert.equal(dom.window.document.querySelector(".company-pagination").textContent, "remote");
});
