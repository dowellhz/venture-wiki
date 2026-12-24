const { JSDOM } = require("jsdom");
const assert = require("node:assert/strict");
const test = require("node:test");

const view = require("../frontend/entry-content-chart-view.js");

test("entry content chart view renders accessible svg and keeps provenance note", () => {
  const html = view.renderSectionCharts("财务与经营数据", {
    kind: "financialData",
    tables: [{
      title: "收入趋势",
      headers: ["指标", "2023年", "2024年", "2025年"],
      rows: [["收入", "1亿元", "1.5亿元", "2亿元"]]
    }]
  });

  assert.match(html, /data-chart-kind="line"/);
  assert.match(html, /<svg[^>]+role="img"[^>]+aria-label=/);
  assert.match(html, /<circle[^>]+><title>2023年 · 收入 · 1亿元<\/title><\/circle>/);
  assert.match(html, /精确值、口径与备注以表格为准/);
  assert.match(html, /单位：亿人民币/);
});

test("entry content chart view escapes labels and returns empty for unsuitable data", () => {
  const html = view.renderSectionCharts("财务与经营数据", {
    kind: "financialData",
    tables: [{
      title: "<img src=x onerror=alert(1)>",
      headers: ["指标", "2023年", "2024年"],
      rows: [["收入<script>", "1亿元", "2亿元"]]
    }]
  });

  assert.equal(JSDOM.fragment(html).querySelector("img, script"), null);
  assert.match(html, /&lt;img/);
  assert.equal(view.renderSectionCharts("风险与问题", { kind: "text" }), "");
});

test("entry content chart view renders persisted financing growth with gaps and quality note", () => {
  const html = view.renderFinancingGrowthCharts({
    period: "monthly",
    charts: [{
      kind: "bar",
      title: "最近三个月披露融资金额",
      takeaway: "披露率不足时不计算增长",
      categories: ["26-05", "26-06", "26-07"],
      unit: "亿元人民币",
      series: [{ name: "披露金额", values: [1, null, 2], rawValues: ["1亿元", "无可用金额", "2亿元"] }]
    }]
  });

  assert.match(html, /financing-growth-charts/);
  assert.match(html, /披露率不足时不计算增长/);
  assert.equal((html.match(/entry-chart-bar/g) || []).length, 2);
  assert.match(html, /未披露金额按缺失值处理，不计为零/);
});

test("entry content bar charts keep the first and last bars inside the plot area", () => {
  const html = view.renderFinancingGrowthCharts({
    period: "monthly",
    charts: [{
      kind: "bar",
      title: "月度融资事件数",
      categories: ["26-04", "26-05", "26-06", "26-07"],
      unit: "起",
      series: [{ name: "事件数", values: [2, 4, 3, 5] }]
    }]
  });
  const bars = [...html.matchAll(/<rect class="entry-chart-bar[^>]+x="([\d.]+)"[^>]+width="([\d.]+)"/g)]
    .map((match) => ({ x: Number(match[1]), width: Number(match[2]) }));
  const labelPositions = [...html.matchAll(/<text class="entry-chart-x-label" x="([\d.]+)"/g)]
    .map((match) => Number(match[1]));

  assert.equal(bars.length, 4);
  assert.equal(labelPositions.length, 4);
  assert.ok(bars[0].x >= 68, `first bar starts at ${bars[0].x}`);
  assert.ok(bars.at(-1).x + bars.at(-1).width <= 738, "last bar must stay inside the plot area");
  bars.forEach((bar, index) => {
    assert.equal(labelPositions[index], bar.x + bar.width / 2);
  });
});

test("entry content chart view renders AI-selected report charts without accepting executable markup", () => {
  const html = view.renderFinancingReportCharts({
    status: "generated",
    charts: [{
      kind: "bar",
      title: "AI 技术层融资分布<script>",
      categories: ["Agent", "基础设施"],
      unit: "起",
      series: [{ name: "融资事件数", values: [7, 4] }]
    }]
  });

  assert.match(html, /financing-report-charts/);
  assert.equal(JSDOM.fragment(html).querySelector("script"), null);
  assert.match(html, /AI 仅从系统结构化候选中选图/);
  assert.equal((html.match(/entry-chart-bar/g) || []).length, 2);
});
