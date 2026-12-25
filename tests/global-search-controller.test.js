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

test("search renders split UTF-8 previews, retains them on disconnect and cancels repeated submissions", async t => {
  const dom = new JSDOM('<input id="globalSearch" value="企业"><main id="results"></main>');
  const previous = global.window;
  global.window = dom.window;
  t.after(() => { global.window = previous; dom.window.close(); });
  for (const file of ["../frontend/global-search-view.js", "../frontend/global-search-controller.js"]) {
    delete require.cache[require.resolve(file)];
    require(file);
  }
  const $ = selector => dom.window.document.querySelector(selector);
  const requests = [];
  const controller = window.WikiGlobalSearchController.create({
    $, getCurrentView: () => "wiki",
    apiClient: {
      request: async (url, options) => {
        assert.equal(url, "/api/search");
        assert.equal(options.headers.Accept, "application/x-ndjson");
        const stream = new ReadableStream({ start: writer => requests.push({ writer, signal: options.signal }) });
        return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8" } });
      }
    },
    renderEntryDetail: () => { $("#results").innerHTML = controller.renderGlobalSearchMain(); }
  });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const line = data => Buffer.from(JSON.stringify(data) + "\n");
  const preview = line({ type: "preview", results: [{ title: "企业", usCompanyId: "us" }] });
  const final = line({ type: "complete", result: { mode: "vector+text", results: [{ title: "最终", entryId: "cn" }] } });
  controller.submitGlobalSearch();
  const split = preview.indexOf("企") + 1;
  requests[0].writer.enqueue(preview.subarray(0, split));
  requests[0].writer.enqueue(preview.subarray(split));
  await tick();
  assert.equal($("[data-search-us-company]").textContent.trim(), "企业");
  assert.equal(controller.getState().pending, true);
  requests[0].writer.close();
  await tick();
  assert.equal(controller.getState().pending, false);
  assert.ok($("[data-search-us-company]"));
  assert.match($("#results").textContent, /向量结果未加载/);
  controller.submitGlobalSearch();
  controller.submitGlobalSearch();
  assert.equal(requests[1].signal.aborted, true);
  requests[1].writer.enqueue(final);
  requests[1].writer.close();
  await tick();
  assert.equal(controller.getState().pending, true);
  requests[2].writer.enqueue(Buffer.concat([preview, final]));
  await tick();
  assert.equal(controller.getState().pending, true, "consume EOF before releasing the reader");
  requests[2].writer.close();
  await tick();
  assert.equal($("[data-search-entry]").textContent.trim(), "最终");
  controller.submitGlobalSearch();
  controller.clearGlobalSearch();
  assert.equal(requests[3].signal.aborted, true);
  requests[3].writer.close();
  await tick();
  assert.equal(controller.getState().query, "");
  $("#globalSearch").value = "其他";
  controller.submitGlobalSearch();
  requests[4].writer.enqueue(final);
  requests[4].writer.close();
  await tick();
  assert.equal(controller.getState().pending, false);
  assert.equal($("[data-search-entry]").textContent.trim(), "最终");
  assert.equal(requests.length, 5, "cloning the response must not issue another search");
});
