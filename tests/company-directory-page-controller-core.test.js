const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
require("../frontend/company-directory-page-view.js");
const { create } = require("../frontend/company-directory-page-controller.js");

test("company directory page controller swaps only page fragments", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="entryDetail">
      <div class="company-list-filters" data-stable="1">filters</div>
      <div class="company-list-meta">old meta</div>
      <div class="company-list-report" aria-label="公司条目列表">old rows</div>
      <nav class="company-pagination">old pages</nav>
    </div>
    <div id="entryTrace">trace</div>
  `);
  let pageRequested = false;
  let routeRendered = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 2 }),
      getCurrentCompanyPage: () => {
        pageRequested = true;
        return { currentPage: 2 };
      }
    },
    wikiDirectoryView: {
      renderCompanyListPage: () => `
        <div class="company-list-meta">new meta</div>
        <div class="company-list-report" aria-label="公司条目列表">new rows</div>
        <nav class="company-pagination">new pages</nav>
      `
    },
    syncUrlState: () => {},
    renderWikiRoute: () => { routeRendered = true; },
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司"
  });

  const rendered = await controller.renderCompanyPageRoute();

  assert.equal(rendered, true);
  assert.equal(pageRequested, true);
  assert.equal(routeRendered, false);
  assert.equal(dom.window.document.querySelector(".company-list-filters").textContent, "filters");
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "new meta");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "new rows");
  assert.equal(dom.window.document.querySelector(".company-pagination").textContent, "new pages");
});

test("company directory page controller falls back when page targets are missing", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="entryDetail"></div>
    <div id="entryTrace">trace</div>
  `);
  let directoryRendered = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: { getCurrentCompanyPage: () => ({}) },
    wikiDirectoryView: { renderCompanyListPage: () => "" },
    syncUrlState: () => {},
    renderGlobalSearchMain: () => "",
    renderTypeDirectory: () => {
      directoryRendered = true;
      return "<article>directory</article>";
    },
    renderWikiHomeDirectory: () => "",
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司"
  });

  const rendered = await controller.renderCompanyPageRoute();

  assert.equal(rendered, true);
  assert.equal(directoryRendered, true);
  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /directory/);
});

test("company directory page controller uses remote lightweight page when available", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <div class="company-list-meta">old meta</div>
      <div class="company-list-report" aria-label="公司条目列表">old rows</div>
      <nav class="company-pagination">old pages</nav>
    </div>
  `);
  let localRequested = false;
  const remoteRequests = [];
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 3 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => {
        localRequested = true;
        return { currentPage: 1 };
      }
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        remoteRequests.push(options);
        return {
          currentPage: 3,
          totalPages: 5,
          total: 41,
          entries: [{ id: "company-1", title: "远端公司" }]
        };
      }
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">${page.currentPage}/${page.totalPages}/${page.total}</div>
        <div class="company-list-report" aria-label="公司条目列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination">pages</nav>
      `
    },
    syncUrlState: () => {},
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司"
  });

  const rendered = await controller.renderCompanyPageRoute();

  assert.equal(rendered, true);
  assert.equal(localRequested, false);
  assert.deepEqual(remoteRequests[0], {
    type: "公司",
    page: 3,
    pageSize: 15,
    level1: "",
    level2: ""
  });
  assert.deepEqual(remoteRequests.slice(1).map((item) => item.page), [2, 4]);
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "3/5/41");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "远端公司");
});

test("company directory page controller preloads remote page before first full list render", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail"></div>
    <div id="entryTrace">trace</div>
  `);
  let remoteOptions = null;
  let remotePage = null;
  let renderedWithRemote = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      setRemoteCompanyPage: (_route, page) => { remotePage = page; },
      getCurrentCompanyPage: () => ({ currentPage: 1, totalPages: 1, total: 0, pageEntries: [] })
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        remoteOptions = options;
        return {
          currentPage: 1,
          totalPages: 1,
          total: 1,
          entries: [{ id: "company-remote", title: "首屏远端公司" }]
        };
      }
    },
    wikiDirectoryView: { renderCompanyListPage: () => "" },
    syncUrlState: () => {},
    renderTypeDirectory: () => {
      renderedWithRemote = Boolean(remotePage);
      return `
        <article>
          <div class="company-list-meta">${remotePage ? `total ${remotePage.total}` : "正在加载公司列表..."}</div>
          <div class="company-list-report" aria-label="公司条目列表">${remotePage?.pageEntries?.[0]?.title || "正在加载公司条目"}</div>
          <nav class="company-pagination"></nav>
        </article>
      `;
    },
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
    level1: "",
    level2: ""
  });
  assert.equal(renderedWithRemote, true);
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 1");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "首屏远端公司");
});

test("company directory page controller drops stale company page responses after route changes", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <div class="company-list-meta">old meta</div>
      <div class="company-list-report" aria-label="AI 公司列表">old rows</div>
      <nav class="company-pagination">old pages</nav>
    </div>
  `);
  let route = { level1: "AI 与智能化", level2: "", layout: "cards", page: 1 };
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => route,
      hasActiveCompanyListFilters: () => false,
      setRemoteCompanyPage: () => {}
    },
    wikiDirectoryClient: {
      fetchEntries: () => fetchPromise
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">${page.total}</div>
        <div class="company-list-report" aria-label="AI 公司列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination">remote</nav>
      `
    },
    syncUrlState: () => {},
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司"
  });

  const renderPromise = controller.renderCompanyPageRoute();
  route = { level1: "医疗健康", level2: "", layout: "cards", page: 1 };
  resolveFetch({
    currentPage: 1,
    totalPages: 1,
    total: 1,
    entries: [{ id: "company_stale", title: "旧请求公司" }]
  });

  const rendered = await renderPromise;

  assert.equal(rendered, false);
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent.trim(), "正在加载公司条目");
  assert.equal(dom.window.document.querySelector(".company-list-report .loading-state").textContent.trim(), "正在加载公司条目");
  assert.equal(dom.window.document.querySelector(".company-list-report .empty"), null);
});

test("company directory page controller replaces stale type shell before company hydration", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <article>
        <header class="directory-head">速递</header>
        <div class="company-list-meta">共 7 个条目</div>
        <div class="company-list-report" aria-label="速递列表">医疗行业周报</div>
        <nav class="company-pagination"></nav>
      </article>
    </div>
  `);
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      setRemoteCompanyPage: () => {}
    },
    wikiDirectoryClient: { fetchEntries: () => fetchPromise },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">total ${page.total}</div>
        <div class="company-list-report" aria-label="公司条目列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination"></nav>
      `
    },
    syncUrlState: () => {},
    renderTypeDirectory: (_type, options = {}) => options.companyPageState?.page ? `
      <article>
        <header class="directory-head">公司</header>
        <div class="company-list-meta">total ${options.companyPageState.page.total}</div>
        <div class="company-list-report" aria-label="公司条目列表">${options.companyPageState.page.pageEntries[0].title}</div>
        <nav class="company-pagination"></nav>
      </article>
    ` : `
      <article>
        <header class="directory-head">公司</header>
        <div class="company-list-meta">正在加载公司列表...</div>
        <div class="company-list-report" aria-label="公司条目列表">正在加载公司条目</div>
        <nav class="company-pagination"></nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  const renderPromise = controller.renderCompanyPageRoute();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(dom.window.document.querySelector(".directory-head").textContent, "公司");
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "正在加载公司列表...");
  assert.equal(dom.window.document.querySelector(".company-list-report").getAttribute("aria-label"), "公司条目列表");
  resolveFetch({
    currentPage: 1,
    totalPages: 1,
    total: 1,
    entries: [{ id: "company-remote", title: "远端公司" }]
  });
  await renderPromise;
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 1");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "远端公司");
});
