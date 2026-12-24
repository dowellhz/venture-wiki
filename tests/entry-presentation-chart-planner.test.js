"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildChartSlide,
  parseCount
} = require("../report/pptx/entry-presentation-chart-planner.js");

test("presentation chart planner converts bounded event statistics into native chart data", () => {
  const chart = buildChartSlide({
    title: "行业结构",
    headers: ["行业", "中国事件数", "中国披露金额（约）", "海外事件数"],
    rows: [
      ["AI / 应用层", "13", "约30亿元", "47"],
      ["AI / 基础设施层", "9", "约15亿元", "20"],
      ["AI / Agent", "1", "约5亿元", "23"]
    ]
  });

  assert.equal(chart.kind, "chart");
  assert.equal(chart.chartType, "bar");
  assert.deepEqual(chart.series.map((series) => series.name), ["中国事件数", "海外事件数"]);
  assert.deepEqual(chart.series[1].values, [47, 20, 23]);
});

test("presentation chart planner selects doughnut and column layouts for suitable single series", () => {
  const industry = buildChartSlide({
    title: "行业结构",
    headers: ["行业", "事件数", "占比"],
    rows: [["应用层", "60", "43.8%"], ["基础设施", "29", "21.2%"], ["Agent", "24", "17.5%"]]
  });
  const amount = buildChartSlide({
    title: "金额分层",
    headers: ["金额区间", "事件数", "占比"],
    rows: [["1000万元以下", "3", "2.2%"], ["1000万—1亿元", "36", "26.3%"], ["1亿—10亿元", "47", "34.3%"]]
  });

  assert.equal(industry.chartType, "doughnut");
  assert.equal(amount.chartType, "column");
});

test("presentation chart planner preserves complex or nonnumeric tables", () => {
  assert.equal(buildChartSlide({
    title: "重点公司",
    headers: ["公司", "金额"],
    rows: [["A", "约1亿元"], ["B", "未披露"], ["C", "2亿元"]]
  }), null);
  assert.equal(parseCount("1,234起"), 1234);
  assert.equal(parseCount("约 3 起"), null);
});
