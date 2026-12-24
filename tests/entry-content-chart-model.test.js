const assert = require("node:assert/strict");
const test = require("node:test");

const model = require("../frontend/entry-content-chart-model.js");

test("entry content chart model derives separate financial trend charts by unit", () => {
  const charts = model.buildSectionCharts("财务与经营数据", {
    kind: "financialData",
    tables: [{
      title: "核心财务指标",
      headers: ["指标", "2023年", "2024年", "2025年"],
      rows: [
        ["收入", "166,841", "205,000", "260,000"],
        ["净利润", "12,000", "18,000", "25,000"],
        ["毛利率", "51%", "54%", "58%"]
      ],
      notes: ["单位：人民币千元"]
    }]
  });

  assert.equal(charts.length, 2);
  assert.equal(charts[0].kind, "line");
  assert.equal(charts[0].unit, "亿人民币");
  assert.deepEqual(charts[0].categories, ["2023年", "2024年", "2025年"]);
  assert.deepEqual(charts[0].series.map((series) => series.name), ["收入", "净利润"]);
  assert.deepEqual(charts[0].series[1].values, [0.12, 0.18, 0.25]);
  assert.equal(charts[1].unit, "%");
  assert.deepEqual(charts[1].series[0].values, [51, 54, 58]);
});

test("entry content chart model supports period rows and categorical comparisons", () => {
  const trend = model.buildSectionCharts("财务与经营数据", {
    kind: "financialData",
    tables: [{
      headers: ["年份", "收入", "客户数"],
      rows: [["2023年", "1亿元", "12"], ["2024年", "1.8亿元", "20"]]
    }]
  });
  const comparison = model.buildSectionCharts("财务与经营数据", {
    kind: "financialData",
    tables: [{
      title: "地区收入",
      headers: ["地区", "收入"],
      rows: [["中国", "2亿元"], ["美国", "1亿元"], ["欧洲", "0.8亿元"]]
    }]
  });

  assert.equal(trend.length, 2);
  assert.ok(trend.every((chart) => chart.kind === "line"));
  assert.equal(comparison.length, 1);
  assert.equal(comparison[0].kind, "bar");
  assert.deepEqual(comparison[0].categories, ["中国", "美国", "欧洲"]);
});

test("entry content chart model charts same-currency financing and rejects unsafe values", () => {
  const charts = model.buildSectionCharts("融资历史", {
    kind: "financingData",
    events: [
      { date: "2023年", round: "A轮", amount: "$12M" },
      { date: "2024年", round: "B轮", amount: "$25M" },
      { date: "2025年", round: "C轮", amount: "$40M" }
    ]
  });
  const mixed = model.buildSectionCharts("融资历史", {
    kind: "financingData",
    events: [
      { date: "2023年", round: "A轮", amount: "$12M" },
      { date: "2024年", round: "B轮", amount: "1亿元" }
    ]
  });

  assert.equal(charts.length, 1);
  assert.equal(charts[0].kind, "bar");
  assert.equal(charts[0].unit, "百万美元");
  assert.deepEqual(charts[0].series[0].values, [12, 25, 40]);
  assert.deepEqual(mixed, []);
  assert.equal(model.parseNumericCell("1.2至1.5亿元"), null);
  assert.equal(model.parseNumericCell("未披露"), null);
});

test("entry content chart model labels an undated financing event without inventing a date", () => {
  const charts = model.buildSectionCharts("融资历史", {
    kind: "financingData",
    events: [
      { date: "", round: "B轮", amount: "$312m" },
      { date: "2026-08-03", round: "C轮", amount: "$312 million" }
    ]
  });

  assert.equal(charts.length, 1);
  assert.equal(charts[0].title, "融资金额对比");
  assert.deepEqual(charts[0].categories, ["日期未披露 · B轮", "2026-08-03 · C轮"]);
});

test("entry content chart model requires enough reliable numeric coverage", () => {
  const charts = model.buildSectionCharts("财务与经营数据", {
    kind: "financialData",
    tables: [{
      headers: ["指标", "2023年", "2024年", "2025年"],
      rows: [["收入", "1亿元", "未披露", "-"]]
    }]
  });

  assert.deepEqual(charts, []);
  assert.deepEqual(model.buildSectionCharts("风险与问题", { kind: "text", value: "风险" }), []);
});
