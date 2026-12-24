"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  MAX_BULLETS_PER_SLIDE,
  MAX_BULLET_CHARS,
  buildEntryPresentationPlan,
  partitionWideTable
} = require("../report/pptx/entry-presentation-plan-builder.js");

test("entry presentation plan maps authoritative company fields and financing tables", () => {
  const plan = buildEntryPresentationPlan({
    id: "entry_1",
    title: "示例科技",
    type: "公司",
    status: "已发布",
    summary: "示例科技为企业客户提供智能研究平台。",
    companyIntro: "示例科技是一家企业级软件公司。",
    sections: {
      核心业务: "提供知识管理、行业研究和企业问答服务。",
      本轮融资: "2026 年完成 A 轮融资。"
    },
    formattedSections: {
      本轮融资: {
        kind: "financingData",
        rounds: [{ date: "2026年7月", round: "A轮", amount: "1亿元", investors: "示例资本" }]
      }
    },
    sourceIds: ["source_1"]
  }, {
    entries: [],
    sources: [{
      id: "source_1",
      title: "示例科技融资新闻",
      path: "https://news.example.com/funding",
      createdAt: "2026-07-30T00:00:00.000Z"
    }]
  }, { generatedAt: "2026-08-01T08:00:00.000Z" });

  assert.equal(plan.schemaVersion, 3);
  assert.ok(plan.slides.every((slide) => /^slide-[0-9a-f]{16}$/.test(slide.slideId)));
  assert.ok(plan.slides.every((slide) => slide.layoutIntent?.groupId === slide.visualGroupId));
  assert.equal(plan.slides[0].kind, "cover");
  assert.ok(plan.slides.some((slide) => slide.kind === "bullets" && slide.title === "核心摘要"));
  const financing = plan.slides.find((slide) => slide.kind === "table" && /本轮融资/.test(slide.title));
  assert.deepEqual(financing.headers, ["时间", "轮次", "金额", "投资方", "估值", "资金用途"]);
  assert.equal(financing.rows[0][3], "示例资本");
  const sources = plan.slides.find((slide) => slide.kind === "sources");
  assert.equal(sources.sources[0].title, "示例科技融资新闻");
});

test("entry presentation plan paginates markdown without exceeding text budgets", () => {
  const paragraph = "该行业正在形成新的商业模式和竞争格局，企业需要持续验证客户需求和规模化交付能力。".repeat(20);
  const plan = buildEntryPresentationPlan({
    id: "industry_1",
    title: "行业研究",
    type: "行业",
    renderMode: "markdown",
    companyIntro: `# 行业研究\n\n## 核心结论\n\n${paragraph}\n\n## 数据\n\n| 指标 | 2025 | 2026 |\n| --- | --- | --- |\n| 市场规模 | 100 | 130 |`,
    sourceIds: []
  }, { entries: [], sources: [] }, { generatedAt: "2026-08-01T08:00:00.000Z" });

  const bulletSlides = plan.slides.filter((slide) => slide.kind === "bullets");
  assert.ok(bulletSlides.length > 1);
  assert.ok(bulletSlides.every((slide) => slide.bullets.length <= MAX_BULLETS_PER_SLIDE));
  assert.ok(bulletSlides.flatMap((slide) => slide.bullets).every((bullet) => bullet.length <= MAX_BULLET_CHARS));
  assert.ok(plan.slides.some((slide) => slide.kind === "table" && slide.headers[0] === "指标"));
  assert.equal(plan.slides.at(-1).kind, "sources");
});

test("entry presentation plan removes inline source annotations before pagination", () => {
  const plan = buildEntryPresentationPlan({
    id: "weekly_ai_1",
    title: "AI 行业周报",
    type: "行业",
    renderMode: "markdown",
    companyIntro: [
      "# AI 行业周报",
      "## 早期信号",
      "- 具身智能公司完成新融资，并开始验证量产路径。【来源：公司资料，来源URL 11】",
      "## 产业链",
      "第一家公司完成融资。【来源：公司资料，来源URL 22】",
      "第二家公司完成融资。【来源：公司资料，来源URL 23】"
    ].join("\n")
  }, { entries: [], sources: [] });

  const bullets = plan.slides
    .filter((slide) => slide.kind === "bullets")
    .flatMap((slide) => slide.bullets || []);

  assert.ok(bullets.every((bullet) => !/来源URL|【来源/.test(bullet)));
  assert.ok(bullets.every((bullet) => !/^\d+】$/.test(bullet)));
  assert.ok(bullets.includes("第一家公司完成融资。"));
  assert.ok(bullets.includes("第二家公司完成融资。"));
});

test("entry presentation plan preserves paragraph groups when one company paragraph is paginated", () => {
  const longDetail = "聚焦推理芯片和大模型部署，正在验证量产能力与客户交付。".repeat(5);
  const plan = buildEntryPresentationPlan({
    id: "weekly_company_groups",
    title: "AI 行业周报",
    type: "行业",
    renderMode: "markdown",
    companyIntro: `# 中国AI融资与公司动态\n\n## 核心公司分析\n\n元川微（Pre-A轮）：${longDetail}\n\n雨舟科技（天使轮）：${longDetail}`
  }, { entries: [], sources: [] });
  const slide = plan.slides.find((item) => item.title === "核心公司分析");

  assert.equal(slide.bulletGroups.length, 2);
  assert.ok(slide.bulletGroups.every((group) => group.continued));
  assert.ok(slide.bulletGroups.every((group) => group.items.length >= 2));
});

test("entry presentation plan preserves markdown parent sections for regional context", () => {
  const plan = buildEntryPresentationPlan({
    id: "industry_regions",
    title: "医疗融资月报",
    type: "行业",
    renderMode: "markdown",
    companyIntro: [
      "# 中国医疗融资概览",
      "## 总体情况",
      "中国融资共 10 起。",
      "## 赛道分布",
      "| 赛道 | 事件数 |",
      "| --- | --- |",
      "| 医疗器械 | 6 |",
      "# 海外医疗融资概览",
      "## 总体情况",
      "海外融资共 12 起。"
    ].join("\n")
  }, { entries: [], sources: [] });

  const chinaOverview = plan.slides.find((slide) => slide.title === "总体情况");
  const chinaTable = plan.slides.find((slide) => slide.kind === "table" && slide.title === "赛道分布");
  const overseasOverview = plan.slides.find((slide) => slide.title === "总体情况（续）");

  assert.equal(chinaOverview.sectionTitle, "中国医疗融资概览");
  assert.equal(chinaTable.sectionTitle, "中国医疗融资概览");
  assert.equal(overseasOverview.sectionTitle, "海外医疗融资概览");
});

test("entry presentation plan partitions wide tables without dropping cells", () => {
  const headers = ["指标", "2021", "2022", "2023", "2024", "2025", "2026"];
  const rows = [["收入", "1", "2", "3", "4", "5", "6"]];

  const partitions = partitionWideTable(headers, rows);

  assert.equal(partitions.length, 2);
  assert.deepEqual(partitions[0].headers, ["指标", "2021", "2022", "2023", "2024", "2025"]);
  assert.deepEqual(partitions[1].headers, ["指标", "2026"]);
  assert.deepEqual(partitions.flatMap((part) => part.rows[0].slice(1)), rows[0].slice(1));
});

test("entry presentation plan supports person and brief entries without leaking unrelated sources", () => {
  const state = {
    entries: [],
    sources: [
      { id: "person_source", title: "人物专访", path: "https://example.com/interview", usedBy: ["person_1"] },
      { id: "unrelated_source", title: "无关材料", path: "https://example.com/unrelated", usedBy: ["other_entry"] }
    ]
  };
  const personPlan = buildEntryPresentationPlan({
    id: "person_1",
    title: "张三",
    type: "人物",
    summary: "张三是示例科技创始人。",
    companyIntro: "张三长期从事企业软件研发。",
    sections: { 主要经历: "曾负责多项企业知识管理产品。" },
    sourceIds: []
  }, state, { generatedAt: "2026-08-01T08:00:00.000Z" });
  const sourceSlide = personPlan.slides.find((slide) => slide.kind === "sources");
  assert.deepEqual(sourceSlide.sources.map((source) => source.title), ["人物专访"]);
  assert.ok(personPlan.slides.some((slide) => slide.title === "人物简介"));
  assert.ok(personPlan.slides.some((slide) => slide.title === "主要经历"));

  const briefPlan = buildEntryPresentationPlan({
    id: "brief_1",
    title: "融资速递",
    type: "速递",
    renderMode: "markdown",
    companyIntro: "# 融资速递\n\n## 今日要点\n\n示例科技完成新一轮融资。",
    sourceIds: []
  }, state, { generatedAt: "2026-08-01T08:00:00.000Z" });
  assert.ok(briefPlan.slides.some((slide) => slide.kind === "bullets" && slide.title === "今日要点"));
  assert.equal(briefPlan.slides.at(-1).note.includes("未关联"), true);
});
