const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");

global.window = global;
require("../frontend/app-dashboard-view.js");

test("app dashboard keeps US navigation fixed between company and person after hydration", () => {
  const nodes = new Map();
  const $ = (selector) => {
    const id = String(selector || "").replace(/^#/, "");
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "", textContent: "", title: "" });
    return nodes.get(id);
  };
  const view = global.WikiAppDashboardView.create({
    $,
    appViewModel: {
      getTypeFilters: () => [
        { type: "公司", count: 1, active: true },
        { type: "人物", count: 2, active: false },
        { type: "行业", count: 3, active: false }
      ]
    },
    adminViewModel: { getTokenUsage: () => null },
    navIcon: (type) => `<i>${type}</i>`
  });

  view.renderTypeFilters();

  const primaryHtml = nodes.get("typeFilters").innerHTML;
  const secondaryHtml = nodes.get("secondaryTypeFilters").innerHTML;
  assert.match(primaryHtml, /data-type="公司"/);
  assert.doesNotMatch(primaryHtml, /data-view="us"|data-type="人物"|data-type="行业"/);
  assert.match(secondaryHtml, /data-type="人物"[\s\S]*data-type="行业"/);
  assert.doesNotMatch(secondaryHtml, /data-view="us"/);
});

test("app dashboard preserves industry focus while updating the active filter", () => {
  const dom = new JSDOM(`
    <div id="typeFilters">
      <button class="filter-chip active" data-type="公司"><span>公司</span><strong></strong></button>
    </div>
    <div id="secondaryTypeFilters">
      <button class="filter-chip" data-type="人物"><span>人物</span><strong></strong></button>
      <button class="filter-chip" data-type="行业"><span>行业</span><strong></strong></button>
      <button class="filter-chip" data-type="速递"><span>速递</span><strong></strong></button>
    </div>
  `);
  const industryButton = dom.window.document.querySelector('[data-type="行业"]');
  industryButton.focus();
  const view = global.WikiAppDashboardView.create({
    $: (selector) => dom.window.document.querySelector(selector),
    appViewModel: {
      getTypeFilters: () => [
        { type: "公司", count: 10, active: false },
        { type: "人物", count: 20, active: false },
        { type: "行业", count: 30, active: true },
        { type: "速递", count: 40, active: false }
      ]
    },
    adminViewModel: { getTokenUsage: () => null }
  });

  view.renderTypeFilters();
  view.renderTypeFilters();

  assert.equal(dom.window.document.activeElement, industryButton);
  assert.equal(dom.window.document.querySelector('[data-type="行业"]'), industryButton);
  assert.equal(industryButton.classList.contains("active"), true);
  assert.equal(industryButton.getAttribute("aria-current"), "page");
  assert.equal(industryButton.querySelector("strong").textContent, "30");
});

test("app dashboard renders non-empty token usage categories", () => {
  const nodes = new Map();
  const $ = (selector) => {
    const id = String(selector || "").replace(/^#/, "");
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "", textContent: "", title: "" });
    return nodes.get(id);
  };
  const view = global.WikiAppDashboardView.create({
    $,
    appViewModel: { getBackendAvailable: () => true },
    adminViewModel: {
      getTokenUsage: () => ({
        todayTotal: { totalTokens: 300 },
        total: { totalTokens: 1200 },
        grandTotal: { totalTokens: 3600 },
        coverage: {
          complete: false,
          startsAt: "2026-08-04T04:00:00.000Z",
          requestedFrom: "2026-08-01T00:00:00.000Z"
        },
        byType: [
          { type: "联网检索", totalTokens: 200 },
          { type: "企业研究", totalTokens: 800 },
          { type: "内容与演示", totalTokens: 100 },
          { type: "问答", totalTokens: 60 },
          { type: "其他", totalTokens: 0 }
        ],
        byTypeGrandTotal: [
          { type: "联网检索", totalTokens: 1000 },
          { type: "企业研究", totalTokens: 1800 },
          { type: "内容与演示", totalTokens: 700 },
          { type: "问答", totalTokens: 100 },
          { type: "行业研究", totalTokens: 0 },
          { type: "其他", totalTokens: 0 }
        ]
      })
    },
    isCurrentUserAdmin: () => true,
    formatTokenCount: (value) => `${value}T`,
    escapeHtml: (value) => String(value || "")
  });

  view.renderTokenUsage();

  const html = nodes.get("tokenUsageSummary").innerHTML;
  assert.match(html, /联网检索/);
  assert.match(html, /历史累计/);
  assert.match(html, /3600T/);
  assert.match(html, /分类/);
  assert.match(html, /7天/);
  assert.match(html, /累计/);
  assert.match(html, /1000T/);
  assert.match(html, /1800T/);
  assert.match(html, /企业研究/);
  assert.match(html, /内容与演示/);
  assert.match(html, /问答/);
  assert.doesNotMatch(html, /覆盖不足/);
  assert.doesNotMatch(html, /当前持久化统计自|此前已清理的明细无法精确恢复/);
  assert.doesNotMatch(html, /其他/);
  assert.doesNotMatch(html, /行业研究/);
});

test("app dashboard hides token usage for non-admin users", () => {
  const section = { hidden: false };
  const container = {
    innerHTML: "sensitive token usage",
    closest: () => section
  };
  const view = global.WikiAppDashboardView.create({
    $: () => container,
    adminViewModel: {
      getTokenUsage: () => {
        throw new Error("non-admin token usage must not be read");
      }
    },
    isCurrentUserAdmin: () => false
  });

  view.renderTokenUsage();

  assert.equal(section.hidden, true);
  assert.equal(container.innerHTML, "");
});
