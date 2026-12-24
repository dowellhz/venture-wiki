const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
require("../frontend/company-directory-page-view.js");
const { create } = require("../frontend/company-directory-page-controller.js");

test("company category pagination falls back to local directory fragment when remote is unavailable", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <header class="directory-head">stable head</header>
      <div class="company-list-meta">old meta</div>
      <div class="company-list-report" aria-label="AI 公司列表">old rows</div>
      <nav class="company-pagination">old pages</nav>
    </div>
  `);
  let remoteRequested = false;
  let localPageRequested = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "AI 与智能化", level2: "", layout: "cards", page: 2 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => {
        localPageRequested = true;
        return { currentPage: 2, totalPages: 9, total: 86, pageEntries: [{ title: "本地分类公司" }] };
      }
    },
    wikiDirectoryClient: {
      fetchEntries: async () => {
        remoteRequested = true;
        return null;
      }
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">${page.currentPage}/${page.totalPages}/${page.total}</div>
        <div class="company-list-report" aria-label="AI 公司列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination">local pages</nav>
      `,
    },
    syncUrlState: () => {},
    renderTypeDirectory: () => `
      <article>
        <header class="directory-head">new head</header>
        <div class="company-list-meta">显示第 11-20 个，共 86 个公司</div>
        <div class="company-list-report" aria-label="AI 公司列表">分类页公司</div>
        <nav class="company-pagination">分类页分页</nav>
      </article>
    `,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司"
  });

  const rendered = await controller.renderCompanyPageRoute();

  assert.equal(rendered, true);
  assert.equal(remoteRequested, true);
  assert.equal(localPageRequested, true);
  assert.equal(dom.window.document.querySelector(".directory-head").textContent, "stable head");
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "2/9/86");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "本地分类公司");
  assert.equal(dom.window.document.querySelector(".company-pagination").textContent, "local pages");
});

test("company category pagination uses remote page before local filtered entries", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <header class="directory-head">stable head</header>
      <div class="company-list-meta">old meta</div>
      <div class="company-list-report" aria-label="AI 公司列表">old rows</div>
      <nav class="company-pagination">old pages</nav>
    </div>
  `);
  const remoteRequests = [];
  let localPageRequested = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "AI 与智能化", level2: "", layout: "cards", page: 2 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => {
        localPageRequested = true;
        return { currentPage: 2, totalPages: 9, total: 86, pageEntries: [{ title: "本地分类公司" }] };
      }
    },
    wikiDirectoryClient: {
      fetchEntries: async (options) => {
        remoteRequests.push(options);
        return {
          currentPage: 2,
          totalPages: 3,
          total: 21,
          entries: [{ id: "company_remote", title: "远端分类公司" }]
        };
      }
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">${page.currentPage}/${page.totalPages}/${page.total}</div>
        <div class="company-list-report" aria-label="AI 公司列表">${page.pageEntries[0].title}</div>
        <nav class="company-pagination">remote pages</nav>
      `
    },
    syncUrlState: () => {},
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司"
  });

  const rendered = await controller.renderCompanyPageRoute();

  assert.equal(rendered, true);
  assert.equal(localPageRequested, false);
  assert.deepEqual(remoteRequests[0], {
    type: "公司",
    page: 2,
    pageSize: 15,
    level1: "AI 与智能化",
    level2: ""
  });
  assert.deepEqual(remoteRequests.slice(1).map((item) => item.page), [1, 3]);
  assert.equal(dom.window.document.querySelector(".directory-head").textContent, "stable head");
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "2/3/21");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "远端分类公司");
  assert.equal(dom.window.document.querySelector(".company-pagination").textContent, "remote pages");
});

test("company directory page controller requests remote pagination when list filters are active", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <div class="company-list-meta">old meta</div>
      <div class="company-list-report" aria-label="公司条目列表">old rows</div>
      <nav class="company-pagination">old pages</nav>
    </div>
  `);
  let remoteRequested = false;
  let localRequested = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => true,
      getCurrentCompanyPage: () => {
        localRequested = true;
        return { currentPage: 1, totalPages: 1, total: 1, pageEntries: [{ title: "本地公司" }] };
      }
    },
    wikiDirectoryClient: {
      fetchEntries: async () => {
        remoteRequested = true;
        return null;
      }
    },
    wikiDirectoryView: {
      renderCompanyListPage: (page) => `
        <div class="company-list-meta">${page.total}</div>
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
  assert.equal(localRequested, true);
  assert.equal(remoteRequested, true);
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "本地公司");
});
