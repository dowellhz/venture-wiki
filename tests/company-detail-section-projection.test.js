const assert = require("node:assert/strict");
const test = require("node:test");

const {
  hasHighConfidenceOverlap,
  projectCompanyDetailSections,
  projectCompanyEntrySections
} = require("../shared/company-detail-section-projection.js");
const {
  buildCompanyDetailSectionBlocks,
  orderCompanyDetailSectionEntries
} = require("../shared/company-detail-section-order.js");

test("company detail investment analysis sections stay last behind legacy extensions", () => {
  const entries = [
    ["技术与产品壁垒", "壁垒"],
    ["近期动态", "动态"],
    ["风险与问题", "风险"],
    ["竞争格局与差异化", "竞争"]
  ];

  assert.deepEqual(orderCompanyDetailSectionEntries(entries).map(([title]) => title), [
    "风险与问题",
    "近期动态",
    "竞争格局与差异化",
    "技术与产品壁垒"
  ]);
  assert.deepEqual(buildCompanyDetailSectionBlocks(entries), [
    { kind: "section", entry: entries[2] },
    { kind: "section", entry: entries[1] },
    { kind: "group", key: "investment-analysis", title: "投资分析" },
    { kind: "section", entry: entries[3] },
    { kind: "section", entry: entries[0] }
  ]);
});

test("company detail projection folds only high-confidence repeated sections", () => {
  const repeatedProgress = "2026年7月完成A轮融资，并启动首批医院客户试点。";
  const sections = [
    ["近期动态", repeatedProgress],
    ["经营进展", repeatedProgress],
    ["产品与服务", "提供脑电采集设备和认知康复训练服务。"],
    ["核心业务", "围绕脑电采集、分析和认知康复提供软硬件解决方案。"]
  ];

  assert.deepEqual(projectCompanyDetailSections(sections), [
    ["核心业务", "围绕脑电采集、分析和认知康复提供软硬件解决方案。"],
    ["产品与服务", "提供脑电采集设备和认知康复训练服务。"],
    ["经营进展", repeatedProgress]
  ]);
});

test("company detail projection keeps distinct details and does not mutate input", () => {
  const sections = [
    ["近期动态", "2026年7月在上海发布第二代便携式设备。"],
    ["经营进展", "已完成三家医院试点，并进入医疗器械注册准备阶段。"],
    ["产品与服务", "BrainTree 便携式脑电筛查设备支持24通道采集。"],
    ["核心业务", "面向医疗机构提供脑电信号采集、分析和康复服务。"]
  ];
  const snapshot = structuredClone(sections);

  assert.deepEqual(projectCompanyDetailSections(sections), [
    ["核心业务", "面向医疗机构提供脑电信号采集、分析和康复服务。"],
    ["产品与服务", "BrainTree 便携式脑电筛查设备支持24通道采集。"],
    ["经营进展", "已完成三家医院试点，并进入医疗器械注册准备阶段。"],
    ["近期动态", "2026年7月在上海发布第二代便携式设备。"]
  ]);
  assert.deepEqual(sections, snapshot);
});

test("company detail projection avoids folding short generic phrases", () => {
  assert.equal(hasHighConfidenceOverlap("已完成融资", "公司已完成融资", 0.76), false);
  assert.deepEqual(projectCompanyDetailSections(null), []);
  assert.deepEqual(projectCompanyDetailSections([
    ["经营进展", "公司已完成融资"],
    ["近期动态", "已完成融资"]
  ]), [
    ["经营进展", "公司已完成融资"],
    ["近期动态", "已完成融资"]
  ]);
});

test("company detail projection folds copied core content but keeps the canonical owner", () => {
  const summary = "公司面向工业客户提供具身智能机器人软硬件一体化解决方案。";

  assert.deepEqual(projectCompanyDetailSections([
    ["产品与服务", "机器人控制器和开发平台。"],
    ["核心业务", summary],
    ["公司简介", summary]
  ]), [
    ["公司简介", summary],
    ["产品与服务", "机器人控制器和开发平台。"]
  ]);
});

test("company entry projection is the shared webpage and PDF visibility authority", () => {
  const entry = {
    type: "公司",
    companyIntro: [
      "1. 一句话简介",
      "Acme 提供医疗工作流软件。",
      "3. 创始团队",
      "Alice 为联合创始人。",
      "4. 公司定位",
      "面向医院自动化患者流程。",
      "5. 产品与服务",
      "提供住院和围手术期软件。",
      "9. 客户与案例",
      "已服务超过 100 家医院。"
    ].join("\n"),
    sections: {
      公司简介: "Acme 提供医疗工作流软件。",
      投资领域: "医疗健康 / AI 医疗",
      CEO: "Alice",
      创始团队: "Alice 为联合创始人。",
      公司定位: "面向医院自动化患者流程。",
      产品与服务: "提供住院和围手术期软件。",
      客户与案例: "已服务超过 100 家医院。",
      核心业务: "开发医院运营自动化平台。",
      融资历史: ""
    },
    formattedSections: {
      融资历史: {
        kind: "financingData",
        rounds: [{ date: "2026年7月", round: "D轮", amount: "1亿美元" }]
      }
    }
  };

  assert.deepEqual(projectCompanyEntrySections(entry), [
    ["投资领域", "医疗健康 / AI 医疗"],
    ["CEO", "Alice"],
    ["核心业务", "开发医院运营自动化平台。"],
    ["融资历史", ""]
  ]);
});
