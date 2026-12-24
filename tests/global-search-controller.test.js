const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");

test("global search ignores input until enter submit", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="globalSearchResults"></div>
  `);
  global.window = dom.window;
  dom.window.WikiGlobalSearchView = {
    renderGlobalSearchMain: ({ query }) => `<section>${query}</section>`,
    clearGlobalSearchResults(container) {
      container.hidden = true;
      container.innerHTML = "";
    }
  };
  delete require.cache[require.resolve("../frontend/global-search-controller.js")];
  require("../frontend/global-search-controller.js");

  let appRenderCount = 0;
  let detailRenderCount = 0;
  const routeCalls = [];
  const controller = window.WikiGlobalSearchController.create({
    $: (selector) => dom.window.document.querySelector(selector),
    apiClient: {
      postJson: async () => ({ results: [{ id: "entry_1", title: "测试公司" }], mode: "text" })
    },
    escapeHtml: (value) => String(value || ""),
    getCurrentView: () => "wiki",
    switchView: () => {},
    selectSearchRoute: () => routeCalls.push(["selectSearchRoute"]),
    syncUrlState: (options) => routeCalls.push(["syncUrlState", options]),
    renderApp: () => { appRenderCount += 1; },
    renderEntryDetail: () => { detailRenderCount += 1; }
  });

  const input = dom.window.document.querySelector("#globalSearch");
  input.value = "测试公司";
  controller.handleGlobalSearchInput();

  assert.equal(controller.hasSubmittedSearch(), false);
  assert.equal(controller.getSubmittedQuery(), "");
  assert.equal(appRenderCount, 0);
  assert.equal(detailRenderCount, 0);

  controller.submitGlobalSearch();
  assert.equal(controller.hasSubmittedSearch(), true);
  assert.equal(controller.getSubmittedQuery(), "测试公司");
  assert.equal(appRenderCount, 0);
  assert.equal(detailRenderCount, 1);
  assert.deepEqual(routeCalls, [["selectSearchRoute"], ["syncUrlState", { replace: true }]]);

  input.value = "未提交的新内容";
  controller.handleGlobalSearchInput();
  assert.equal(controller.getSubmittedQuery(), "测试公司");
});

test("global search submit renders vector search in main panel", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="globalSearchResults"></div>
    <main id="entryDetail">知识目录</main>
  `);
  global.window = dom.window;
  dom.window.WikiGlobalSearchView = {
    clearGlobalSearchResults(container) {
      container.hidden = true;
      container.innerHTML = "";
    },
    renderGlobalSearchMain: ({ query, searchState }) => {
      const title = searchState.pending ? "向量搜索 pending" : "向量搜索 results";
      return `<section><h3>${title}</h3><p>${query}</p></section>`;
    }
  };
  delete require.cache[require.resolve("../frontend/global-search-controller.js")];
  require("../frontend/global-search-controller.js");

  const controller = window.WikiGlobalSearchController.create({
    $: (selector) => dom.window.document.querySelector(selector),
    apiClient: {
      postJson: async () => ({ results: [{ id: "entry_1", title: "XSKY" }], mode: "vector" })
    },
    escapeHtml: (value) => String(value || ""),
    getCurrentView: () => "wiki",
    switchView: () => {},
    selectSearchRoute: () => {},
    syncUrlState: () => {},
    renderApp: () => {},
    renderEntryDetail: () => {
      dom.window.document.querySelector("#entryDetail").innerHTML = controller.renderGlobalSearchMain();
    }
  });

  dom.window.document.querySelector("#globalSearch").value = "xsky";
  controller.submitGlobalSearch();

  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /向量搜索 pending/);
  await Promise.resolve();
  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /向量搜索 results/);
  assert.match(dom.window.document.querySelector("#entryDetail").innerHTML, /xsky/);
});
