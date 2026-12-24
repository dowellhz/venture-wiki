const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
require("../frontend/entry-detail-page-view.js");
const { create } = require("../frontend/entry-detail-page-controller.js");

test("entry detail page renders submitted search before wiki directory", () => {
  const dom = new JSDOM(`
    <div class="article-panel"></div>
    <main id="entryDetail">知识目录</main>
    <aside id="entryTrace">trace</aside>
  `);
  let directoryRendered = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    windowRef: dom.window,
    entryDetailViewModel: {
      getEntryDetailState: () => ({ entry: null }),
      setDeferredRender: () => {}
    },
    entryDetailController: {
      renderEntryArticle: () => ""
    },
    getSelectedEntryId: () => "",
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "",
    hasSubmittedSearch: () => true,
    renderGlobalSearchMain: () => `<section class="wiki-search-panel">向量搜索</section>`,
    renderWikiHomeDirectory: () => {
      directoryRendered = true;
      return "<article>知识目录</article>";
    }
  });

  controller.renderEntryDetail();

  assert.equal(directoryRendered, false);
  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /wiki-search-panel/);
  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /向量搜索/);
  assert.equal(dom.window.document.querySelector("#entryTrace").innerHTML, "");
});

test("entry detail page notifies after directory render", () => {
  const dom = new JSDOM(`
    <div class="article-panel"></div>
    <main id="entryDetail"></main>
    <aside id="entryTrace">trace</aside>
  `);
  let renderedType = "";
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    windowRef: dom.window,
    entryDetailViewModel: {
      getEntryDetailState: () => ({ entry: null }),
      setDeferredRender: () => {}
    },
    entryDetailController: {
      renderEntryArticle: () => ""
    },
    getSelectedEntryId: () => "",
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false,
    renderTypeDirectory: () => `<article>公司目录</article>`,
    afterDirectoryRender: ({ wikiDirectoryType }) => {
      renderedType = wikiDirectoryType;
    }
  });

  controller.renderEntryDetail();

  assert.equal(renderedType, "公司");
  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /公司目录/);
});

test("entry detail page delegates HTTP company directory first paint to page route", () => {
  const dom = new JSDOM(`
    <div class="article-panel"></div>
    <main id="entryDetail"></main>
    <aside id="entryTrace">trace</aside>
  `);
  let delegated = false;
  let renderedShell = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    windowRef: dom.window,
    apiBase: "https://example.test",
    entryDetailViewModel: {
      getEntryDetailState: () => ({ entry: null }),
      setDeferredRender: () => {}
    },
    entryDetailController: { renderEntryArticle: () => "" },
    getSelectedEntryId: () => "",
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false,
    renderTypeDirectory: () => {
      renderedShell = true;
      return `<article>正在加载公司列表...</article>`;
    },
    renderCompanyDirectoryPageRoute: () => {
      delegated = true;
      return true;
    }
  });

  controller.renderEntryDetail();

  assert.equal(delegated, true);
  assert.equal(renderedShell, false);
  assert.equal(dom.window.document.querySelector("#entryDetail").innerHTML, "");
});

test("entry detail page delegates HTTP industry first paint instead of rendering an empty directory", () => {
  const dom = new JSDOM(`
    <div class="article-panel"></div>
    <main id="entryDetail"></main>
    <aside id="entryTrace">trace</aside>
  `);
  let delegated = false;
  let renderedEmptyDirectory = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    windowRef: dom.window,
    apiBase: "https://example.test",
    entryDetailViewModel: {
      getEntryDetailState: () => ({ entry: null }),
      setDeferredRender: () => {}
    },
    entryDetailController: { renderEntryArticle: () => "" },
    getSelectedEntryId: () => "",
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "行业",
    hasSubmittedSearch: () => false,
    renderTypeDirectory: () => {
      renderedEmptyDirectory = true;
      return `<article>该目录下暂无条目</article>`;
    },
    renderDirectoryPageRoute: () => {
      delegated = true;
      return true;
    }
  });

  controller.renderEntryDetail();

  assert.equal(delegated, true);
  assert.equal(renderedEmptyDirectory, false);
  assert.doesNotMatch(dom.window.document.querySelector("#entryDetail").textContent, /该目录下暂无条目/);
});

test("entry detail page waits for hydration before rendering compact entry", () => {
  const dom = new JSDOM(`
    <div class="article-panel"></div>
    <main id="entryDetail"></main>
    <aside id="entryTrace">trace</aside>
  `);
  let hydratedEntryId = "";
  let articleRendered = false;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    windowRef: dom.window,
    apiBase: "",
    entryDetailViewModel: {
      getEntryDetailState: () => ({ entry: { id: "entry_1", title: "光擎源", type: "公司", __compact: true }, sectionEntries: [] }),
      setDeferredRender: () => {}
    },
    entryDetailController: {
      renderEntryArticle: () => {
        articleRendered = true;
        return "<article>旧正文</article>";
      }
    },
    getSelectedEntryId: () => "entry_1",
    getCurrentView: () => "wiki",
    hasSubmittedSearch: () => false,
    hydrateEntryDetail: (entryId) => { hydratedEntryId = entryId; },
    ensureEntryDetailHydrated: (entry) => {
      hydratedEntryId = entry.id;
      return "loading";
    }
  });

  controller.renderEntryDetail();

  assert.equal(hydratedEntryId, "entry_1");
  assert.equal(articleRendered, false);
  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /正在加载详情/);
  assert.match(dom.window.document.querySelector("#entryDetail").textContent, /正在加载“光擎源”信息/);
  assert.doesNotMatch(dom.window.document.querySelector("#entryDetail").textContent, /正在读取条目/);
  assert.equal(dom.window.document.querySelector("#entryTrace").innerHTML, "");
});

test("entry detail page shows clicked company name while remote detail loads", () => {
  const dom = new JSDOM(`
    <div class="article-panel"></div>
    <main id="entryDetail"></main>
    <aside id="entryTrace">trace</aside>
  `);
  let hydratedEntryId = "";
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    windowRef: dom.window,
    apiBase: "http://example.test",
    entryDetailViewModel: {
      getEntryDetailState: () => ({ entry: null, sectionEntries: [] }),
      setDeferredRender: () => {}
    },
    entryDetailController: { renderEntryArticle: () => "<article></article>" },
    getSelectedEntryId: () => "entry_remote",
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "公司",
    hasSubmittedSearch: () => false,
    hydrateEntryDetail: (entryId) => { hydratedEntryId = entryId; }
  });

  controller.renderEntryDetail({ loadingEntryTitle: "川土微" });

  assert.equal(hydratedEntryId, "entry_remote");
  assert.match(dom.window.document.querySelector("#entryDetail").textContent, /正在加载“川土微”信息/);
  assert.doesNotMatch(dom.window.document.querySelector("#entryDetail").textContent, /正在读取条目/);
});

test("entry detail page renders deferred references before scrolling to a source row", () => {
  const dom = new JSDOM(`
    <div class="article-panel"></div>
    <main id="entryDetail"></main>
    <aside id="entryTrace"><div class="empty">正在整理来源引用...</div></aside>
  `);
  const entry = { id: "entry_1", title: "Xspark AI", type: "公司" };
  const filters = [];
  let scrolled = null;
  let focused = null;
  const controller = create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    windowRef: dom.window,
    entryDetailViewModel: {
      getEntryDetailState: () => ({ entry, sectionEntries: [] }),
      setEntrySourceTypeFilter: (value) => filters.push(value)
    },
    entryDetailController: { renderEntryArticle: () => "" },
    renderEntryReferences: () => {
      dom.window.document.querySelector("#entryTrace").innerHTML = `
        <table><tbody><tr id="source-C001-01-P2"><td>来源</td></tr></tbody></table>
      `;
      const row = dom.window.document.getElementById("source-C001-01-P2");
      row.scrollIntoView = (options) => { scrolled = options; };
      row.focus = (options) => { focused = options; };
    }
  });

  const opened = controller.openEntrySourceReference("source-C001-01-P2");

  assert.equal(opened, true);
  assert.deepEqual(filters, ["all"]);
  assert.deepEqual(scrolled, { behavior: "smooth", block: "center" });
  assert.deepEqual(focused, { preventScroll: true });
  assert.equal(dom.window.document.getElementById("source-C001-01-P2").getAttribute("tabindex"), "-1");
});
