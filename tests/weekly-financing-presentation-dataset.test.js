"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildWeeklyFinancingPresentationDataset
} = require("../report/pptx/weekly-financing-presentation-dataset.js");

function weeklyEntry() {
  return {
    title: "医疗行业周报",
    type: "速递",
    status: "已发布",
    renderMode: "markdown",
    companyIntro: [
      "# 摘要",
      "本周共发生3起融资事件，中国1起、海外2起，已披露融资总额约8.5亿元人民币。",
      "# 中国医疗融资公司",
      "## 1. [清普生物](/?view=wiki&entry=internal)——C轮融资约6亿元人民币",
      "- **融资日期**：2026-07-21",
      "- **轮次**：C轮",
      "- **金额**：约6亿元人民币",
      "- **投资方**：启明创投、产业资本",
      "- **业务方向**：非阿片类镇痛新药",
      "# 海外医疗融资公司",
      "## 1. [Alpha Health](/?view=us&usCompany=internal)——Series A融资2000万美元",
      "- **融资日期**：2026-07-22",
      "- **轮次**：Series A",
      "- **金额**：2000万美元",
      "- **投资方**：Fund A、Fund B",
      "- **业务方向**：医疗AI",
      "## 2. Beta Bio——Series A融资金额未披露",
      "- **融资日期**：2026-07-23",
      "- **轮次**：Series A",
      "- **金额**：未披露",
      "- **投资方**：Fund C",
      "- **业务方向**：细胞疗法",
      "# 医疗细分赛道分析",
      "### 1. 创新药",
      "| 公司 | 轮次 | 金额 | 地区 | 核心方向 |",
      "| --- | --- | --- | --- | --- |",
      "| 清普生物 | C轮 | 6亿元 | 中国 | 非阿片类镇痛新药 |",
      "| Beta Bio | Series A | 未披露 | 海外 | 细胞疗法 |",
      "### 2. 医疗AI",
      "| 公司 | 轮次 | 金额 | 地区 | 核心方向 |",
      "| --- | --- | --- | --- | --- |",
      "| Alpha Health | Series A | 2000万美元 | 海外 | 医疗AI平台 |"
    ].join("\n")
  };
}

test("weekly financing presentation dataset extracts events and traceable analytics", () => {
  const dataset = buildWeeklyFinancingPresentationDataset(weeklyEntry());

  assert.equal(dataset.events.length, 3);
  assert.deepEqual(dataset.summary, {
    eventCount: 3,
    chinaCount: 1,
    overseasCount: 2,
    disclosedCount: 2,
    undisclosedCount: 1,
    disclosureRate: 67,
    disclosedTotalCnyBillion: 8.5,
    factIds: dataset.summary.factIds
  });
  assert.equal(dataset.events[0].company, "清普生物");
  assert.equal(dataset.events[0].sector, "创新药");
  assert.equal(dataset.events[1].sector, "医疗AI");
  assert.equal(dataset.events[2].disclosed, false);
  assert.deepEqual(dataset.rounds.map((item) => [item.name, item.eventCount]), [["Series A", 2], ["C轮", 1]]);
  assert.equal(dataset.visuals.some((visual) => visual.id === "region-event-count"), true);
  assert.equal(dataset.visuals.some((visual) => visual.id === "sector-event-count"), true);
  assert.ok(dataset.facts.every((fact) => fact.id && fact.field && fact.evidenceSnippet));
});

test("weekly financing presentation dataset reads investor-first AI reports from the event appendix", () => {
  const entry = {
    title: "AI 行业周报",
    type: "速递",
    status: "已发布",
    renderMode: "markdown",
    companyIntro: [
      "# 本周投资简报",
      "本周2起融资事件，中国1起、海外1起，披露总额约3亿元人民币。",
      "# 市场温度计",
      "原始与调整口径一致。",
      "# 事件与来源附录",
      "## 全量事件附录",
      "| 地区 | 公司 | 轮次 | 金额 | 产品层 | 投资方 |",
      "|---|---|---|---|---|---|",
      "| 中国 | 星火智能 | A轮 | 1亿元 | Agent 层 | 示例资本 |",
      "| 海外 | Global Infra | Seed | 2亿元 | 基础设施层 | Global Fund |",
      "## 来源索引",
      "- https://example.com/source"
    ].join("\n")
  };

  const dataset = buildWeeklyFinancingPresentationDataset(entry);

  assert.equal(dataset.events.length, 2);
  assert.equal(dataset.summary.chinaCount, 1);
  assert.equal(dataset.summary.overseasCount, 1);
  assert.equal(dataset.summary.disclosedTotalCnyBillion, 3);
  assert.deepEqual(new Set(dataset.sectors.map((item) => item.name)), new Set(["Agent 层", "基础设施层"]));
  assert.equal(dataset.visuals.some((visual) => visual.id === "sector-event-count"), true);
});

test("weekly financing presentation dataset exposes v2 industry conclusions before company evidence", () => {
  const entry = {
    title: "AI 行业周报",
    type: "速递",
    status: "已发布",
    renderMode: "markdown",
    companyIntro: [
      "# 本周核心行业判断",
      "推理成本下降正在把竞争重心从模型能力转向工作流分发，但当前仍是候选判断。",
      "# 行业阶段与关键变量",
      "行业处于从试验部署转向生产验证阶段。",
      "# 行业机会地图",
      "推理基础设施和可观测性是优先验证方向。",
      "# 反向证据与证伪指标",
      "若生产调用量没有增长，则上述判断被削弱。",
      "# 事件与来源附录",
      "| 地区 | 公司 | 轮次 | 金额 | 产品层 | 投资方 |",
      "|---|---|---|---|---|---|",
      "| 中国 | 星火智能 | A轮 | 1亿元 | Agent 层 | 示例资本 |"
    ].join("\n")
  };

  const dataset = buildWeeklyFinancingPresentationDataset(entry);

  assert.equal(dataset.research.mode, "industry_research");
  assert.match(dataset.research.coreConclusion, /竞争重心/);
  assert.deepEqual(dataset.research.sections.map((section) => section.heading), [
    "本周核心行业判断",
    "行业阶段与关键变量",
    "行业机会地图",
    "反向证据与证伪指标",
    "事件与来源附录"
  ]);
  assert.equal(dataset.events.length, 1);
});

test("weekly financing presentation dataset removes internal link targets from evidence", () => {
  const dataset = buildWeeklyFinancingPresentationDataset(weeklyEntry());
  const serialized = JSON.stringify(dataset);

  assert.doesNotMatch(serialized, /view=wiki|view=us|company=internal|entry=internal/);
  assert.match(serialized, /清普生物/);
  assert.match(serialized, /Alpha Health/);
});

test("weekly financing presentation dataset accepts report-native h3 companies and prefixed labels", () => {
  const entry = weeklyEntry();
  entry.companyIntro = [
    "# 摘要",
    "本周共发生1起融资事件，中国1起、海外0起。",
    "# 中国医疗融资公司",
    "### 瀚越高新材料",
    "- **融资日期：** 2026年7月3日",
    "- **融资轮次：** Pre-A轮",
    "- **融资金额：** 数千万元人民币",
    "- **投资机构：** 龙磐投资",
    "- **业务方向：** 生物制药一次性解决方案",
    "# 美国医疗融资公司",
    "**本周暂无披露的美国医疗健康融资事件。**"
  ].join("\n");

  const dataset = buildWeeklyFinancingPresentationDataset(entry);

  assert.equal(dataset.events.length, 1);
  assert.equal(dataset.events[0].company, "瀚越高新材料");
  assert.equal(dataset.events[0].round, "Pre-A轮");
  assert.equal(dataset.events[0].amountLabel, "数千万元人民币");
  assert.equal(dataset.events[0].investorsLabel, "龙磐投资");
  assert.equal(dataset.events[0].disclosed, true);
});

test("weekly financing presentation dataset promotes persisted growth into native PPT charts", () => {
  const entry = weeklyEntry();
  entry.financingGrowth = {
    period: "weekly",
    charts: [{
      id: "weekly-event-count-growth",
      kind: "line",
      title: "最近四周融资事件数走势",
      takeaway: "融资事件数较上一期增长 50%",
      unit: "起",
      categories: ["07/06", "07/13", "07/20", "07/27"],
      series: [{ name: "融资事件数", values: [2, 3, 2, 3] }]
    }, {
      id: "weekly-amount-growth",
      kind: "bar",
      title: "披露金额趋势",
      unit: "亿元人民币",
      categories: ["07/06", "07/13", "07/20", "07/27"],
      series: [{ name: "披露金额", values: [1, null, 2, 3] }]
    }]
  };

  const dataset = buildWeeklyFinancingPresentationDataset(entry);

  assert.equal(dataset.visuals[0].id, "weekly-event-count-growth");
  assert.equal(dataset.visuals[0].chartType, "line");
  assert.deepEqual(dataset.visuals[0].series[0].values, [2, 3, 2, 3]);
  assert.equal(dataset.visuals.some((visual) => visual.id === "weekly-amount-growth"), false);
  assert.ok(dataset.visuals[0].factIds.length === 4);
});

test("weekly financing presentation dataset prioritizes shared AI-selected charts", () => {
  const entry = weeklyEntry();
  entry.reportCharts = {
    charts: [{
      id: "industry-event-count",
      kind: "bar",
      title: "AI 技术与产品层融资事件分布",
      takeaway: "AI Agent 以 7 起居首。",
      unit: "起",
      categories: ["AI Agent", "基础设施"],
      series: [{ name: "融资事件数", values: [7, 4] }]
    }]
  };

  const dataset = buildWeeklyFinancingPresentationDataset(entry);

  assert.equal(dataset.visuals[0].id, "industry-event-count");
  assert.equal(dataset.visuals[0].chartType, "column");
  assert.deepEqual(dataset.visuals[0].series[0].values, [7, 4]);
  assert.ok(dataset.visuals[0].factIds.length === 2);
  assert.equal(dataset.visuals.some((visual) => visual.id === "region-event-count"), false);
});

test("weekly financing presentation dataset stays empty for non-markdown entries", () => {
  const dataset = buildWeeklyFinancingPresentationDataset({ renderMode: "structured", companyIntro: "正文" });

  assert.deepEqual(dataset.events, []);
  assert.deepEqual(dataset.visuals, []);
});

test("weekly financing presentation dataset keeps AI reports free of medical labels", () => {
  const entry = weeklyEntry();
  entry.title = "AI 行业周报";
  entry.companyIntro = entry.companyIntro
    .replaceAll("中国医疗融资公司", "中国AI融资与公司动态")
    .replaceAll("海外医疗融资公司", "海外AI融资与公司动态")
    .replaceAll("医疗细分赛道分析", "模型、基础设施与应用层信号");

  const dataset = buildWeeklyFinancingPresentationDataset(entry);
  const serialized = JSON.stringify(dataset.metrics);

  assert.equal(dataset.industry, "ai");
  assert.match(serialized, /中国 AI 融资样本/);
  assert.match(serialized, /海外 AI 融资样本/);
  assert.doesNotMatch(serialized, /医疗融资样本/);
});
