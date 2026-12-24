const assert = require("node:assert/strict");
const test = require("node:test");
const { createTestDom, installDomGlobals } = require("./helpers/dom.js");

test("global search view renders vector search result details", () => {
  const restore = installDomGlobals(createTestDom(""), ["window"]);
  delete require.cache[require.resolve("../frontend/global-search-view.js")];
  require("../frontend/global-search-view.js");

  const html = window.WikiGlobalSearchView.renderGlobalSearchMain({
    query: "估值",
    searchState: {
      query: "估值",
      pending: false,
      mode: "vector",
      results: [{
        entryId: "entry_1",
        title: "测试公司",
        type: "公司",
        sourceTitle: "测试来源",
        score: 0.92,
        snippet: "测试公司估值为 10 亿元。"
      }]
    },
    escapeHtml: escapeHtml
  });

  assert.match(html, /向量搜索/);
  assert.match(html, /向量检索 · 1 条/);
  assert.match(html, /匹配 92%/);
  assert.match(html, /公司 · 测试来源/);
  assert.match(html, /测试公司估值为 10 亿元。/);
  assert.match(html, /data-search-entry="entry_1"/);
  assert.match(html, /data-entry-title="测试公司"/);
  restore();
});

test("global search view renders US company results as US detail actions", () => {
  const restore = installDomGlobals(createTestDom(""), ["window"]);
  delete require.cache[require.resolve("../frontend/global-search-view.js")];
  require("../frontend/global-search-view.js");

  const html = window.WikiGlobalSearchView.renderGlobalSearchMain({
    query: "Acme AI",
    searchState: {
      query: "Acme AI",
      pending: false,
      mode: "text",
      results: [{
        usCompanyId: "us_acme_ai",
        title: "Acme AI",
        type: "US公司",
        sourceTitle: "US库",
        score: 107,
        snippet: "Enterprise AI agent company"
      }]
    },
    escapeHtml
  });

  assert.match(html, /data-search-us-company="us_acme_ai"/);
  assert.match(html, /data-us-company-title="Acme AI"/);
  assert.match(html, /US公司 · US库/);
  assert.doesNotMatch(html, /data-search-entry="us_acme_ai"/);
  restore();
});

test("global search view labels RRF scores as fusion scores instead of percentages", () => {
  const restore = installDomGlobals(createTestDom(""), ["window"]);
  delete require.cache[require.resolve("../frontend/global-search-view.js")];
  require("../frontend/global-search-view.js");

  const html = window.WikiGlobalSearchView.renderGlobalSearchMain({
    query: "AI infrastructure",
    searchState: {
      query: "AI infrastructure",
      pending: false,
      mode: "vector+text",
      results: [{
        entryId: "entry_1",
        title: "测试公司",
        type: "公司",
        score: 0.03252,
        scoreKind: "rrf",
        snippet: "全文与向量共同召回。"
      }]
    },
    escapeHtml
  });

  assert.match(html, /融合 0\.033/);
  assert.doesNotMatch(html, /匹配 3%/);
  restore();
});

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
