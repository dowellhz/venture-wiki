const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
require("../frontend/company-directory-page-view.js");
const { create } = require("../frontend/company-directory-page-controller.js");
test("company directory page route renders visible error when page render fails", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail"></div>
    <div id="entryTrace">trace</div>
  `);
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      getCurrentCompanyPage: () => {
        throw new Error("boom");
      }
    },
    wikiDirectoryClient: { fetchEntries: async () => null },
    wikiDirectoryView: { renderCompanyListPage: () => "" },
    syncUrlState: () => {},
    renderTypeDirectory: (_type, options = {}) => options.companyPageState?.status === "error" ? `
      <article>
        <div class="company-list-meta">公司列表加载失败，请稍后重试。</div>
        <div class="company-list-report" aria-label="公司条目列表">公司列表加载失败</div>
        <nav class="company-pagination"></nav>
      </article>
    ` : `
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

  await controller.renderCompanyPageRoute();

  assert.match(dom.window.document.querySelector(".company-list-meta").textContent, /加载失败/);
  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /加载失败/);
});

test("company directory route exits loading when async list replacement fails", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <div class="company-list-meta">正在加载公司列表...</div>
      <div class="company-list-report" aria-label="公司条目列表">正在加载公司条目</div>
      <nav class="company-pagination">old</nav>
    </div>
    <div id="entryTrace">trace</div>
  `);
  let replaceCalls = 0;
  const makeFragment = (metaText, reportText) => {
    const template = dom.window.document.createElement("template");
    template.innerHTML = `
      <div class="company-list-meta">${metaText}</div>
      <div class="company-list-report" aria-label="公司条目列表">${reportText}</div>
      <nav class="company-pagination"></nav>
    `;
    return {
      meta: template.content.querySelector(".company-list-meta"),
      report: template.content.querySelector(".company-list-report"),
      pagination: template.content.querySelector(".company-pagination")
    };
  };
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryViewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      hasActiveCompanyListFilters: () => false,
      setRemoteCompanyPage: () => {},
      getCurrentCompanyPage: () => ({ currentPage: 1, totalPages: 1, total: 0, pageEntries: [] })
    },
    wikiDirectoryClient: {
      fetchEntries: async () => ({
        currentPage: 1,
        totalPages: 1,
        total: 1,
        entries: [{ id: "company-remote", title: "远端公司" }]
      })
    },
    companyDirectoryPageView: {
      renderDirectoryMain: (html) => {
        dom.window.document.querySelector("#entryDetail").innerHTML = html;
        return true;
      },
      clearTrace: () => {},
      getListPageTargets: () => {
        const detail = dom.window.document.querySelector("#entryDetail");
        return {
          detail,
          meta: detail.querySelector(".company-list-meta"),
          report: detail.querySelector(".company-list-report"),
          pagination: detail.querySelector(".company-pagination")
        };
      },
      renderCompanyPageFragment: () => makeFragment("total 1", "远端公司"),
      renderCompanyPageLoadErrorFragment: () => makeFragment("公司列表加载失败，请稍后重试。", "公司列表加载失败"),
      replaceListPage: (targets, next) => {
        replaceCalls += 1;
        if (replaceCalls === 1) throw new Error("stale target");
        targets.meta.replaceWith(next.meta);
        targets.report.replaceWith(next.report);
        targets.pagination.replaceWith(next.pagination);
        return true;
      }
    },
    syncUrlState: () => {},
    renderTypeDirectory: () => `
      <article>
        <div class="company-list-meta">正在加载公司列表...</div>
        <div class="company-list-report" aria-label="公司条目列表">正在加载公司条目</div>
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
  assert.equal(replaceCalls, 2);
  assert.match(dom.window.document.querySelector(".company-list-meta").textContent, /加载失败/);
  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /加载失败/);
});
