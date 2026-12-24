const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
require("../frontend/company-directory-page-view.js");
const { create } = require("../frontend/company-directory-page-controller.js");
test("company directory page controller renders a cached company page without refetching it", async () => {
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
  let readCalls = 0;
  let prefetchCalls = 0;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 })
    },
    companyDirectoryPageDataService: {
      readCachedCompanyPageState: () => ({
        status: "ready",
        source: "cache",
        page: { currentPage: 1, totalPages: 1, total: 1, pageEntries: [{ title: "缓存公司" }] }
      }),
      readCompanyPageState: async () => {
        readCalls += 1;
        throw new Error("cached page should not be fetched again");
      },
      prefetchCompanyNeighborPages: async () => { prefetchCalls += 1; }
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
        <header class="directory-head">公司</header>
        <div class="company-list-meta">${options.companyPageState?.page ? `total ${options.companyPageState.page.total}` : "正在加载公司列表..."}</div>
        <div class="company-list-report" aria-label="公司条目列表">${options.companyPageState?.page?.pageEntries?.[0]?.title || "正在加载公司条目"}</div>
        <nav class="company-pagination"></nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  await controller.renderCompanyPageRoute();

  assert.equal(dom.window.document.querySelector(".directory-head").textContent, "公司");
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "total 1");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "缓存公司");
  assert.equal(readCalls, 0);
  assert.equal(prefetchCalls, 1);
});

test("company directory page controller shows loading until remote company list is ready", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <article>
        <header class="directory-head">公司</header>
        <div class="company-list-meta">显示第 1-10 个，共 51 个公司</div>
        <div class="company-list-report" aria-label="公司条目列表">川土微</div>
        <nav class="company-pagination">1</nav>
      </article>
    </div>
  `);
  let resolveRemote;
  const remoteDone = new Promise((resolve) => {
    resolveRemote = resolve;
  });
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 })
    },
    companyDirectoryPageDataService: {
      readCachedCompanyPageState: () => null,
      readInitialCompanyPageState: () => null,
      readCompanyPageState: () => remoteDone
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">显示第 1-10 个，共 ${page.total} 个公司</div>
        <div class="company-list-report" aria-label="公司条目列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination">1</nav>
      `
    },
    syncUrlState: () => {},
    renderTypeDirectory: (_type, options = {}) => `
      <article>
        <header class="directory-head">公司</header>
        <div class="company-list-meta">${options.companyPageState?.page ? `total ${options.companyPageState.page.total}` : "正在加载公司列表..."}</div>
        <div class="company-list-report" aria-label="公司条目列表">${options.companyPageState?.page?.pageEntries?.[0]?.title || "正在加载公司条目"}</div>
        <nav class="company-pagination"></nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false
  });

  const pendingRender = controller.renderCompanyPageRoute();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent.trim(), "正在加载公司条目");
  assert.equal(dom.window.document.querySelector(".company-list-report .empty"), null);

  resolveRemote({
    status: "ready",
    source: "remote",
    page: { currentPage: 1, totalPages: 1, total: 51, pageEntries: [{ title: "川土微" }] }
  });
  assert.equal(await pendingRender, true);
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "显示第 1-10 个，共 51 个公司");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "川土微");
});
