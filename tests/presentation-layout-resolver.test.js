"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  finalizePresentationPlan,
  normalizeFinalPresentationPlan
} = require("../report/pptx/presentation-plan-finalizer.js");
const {
  presentationBulletRelation,
  resolvePresentationLayout
} = require("../report/pptx/presentation-layout-resolver.js");

test("layout resolver maps sparse, comparison and dense narrative pages to controlled templates", () => {
  const plan = finalizePresentationPlan({
    entryRevision: "phase-3",
    slides: [
      { kind: "cover", title: "测试报告" },
      { kind: "bullets", title: "唯一判断", bullets: ["资金开始集中到临床确定性更高的项目。"] },
      { kind: "bullets", title: "两项对比", bullets: ["中国偏小额分散", "海外偏大额集中"] },
      { kind: "bullets", title: "多项观察", bullets: ["甲", "乙", "丙", "丁", "戊"] },
      { kind: "bullets", title: "实施步骤", bullets: ["1. 收集证据", "2. 核对事实", "3. 形成判断"] },
      { kind: "sources", title: "来源说明" }
    ]
  });

  assert.deepEqual(plan.slides.map((slide) => slide.resolvedLayout.layoutId), [
    "cover-notebook",
    "bullets-focus",
    "bullets-split",
    "bullets-list",
    "bullets-numbered",
    "sources-list"
  ]);
  assert.equal(plan.templateId, "engineer-notebook-vc");
});

test("layout resolver avoids a third identical skeleton when a compatible variant exists", () => {
  const slides = [
    { kind: "cover", title: "测试报告" },
    ...Array.from({ length: 4 }, (_value, index) => ({
      kind: "bullets",
      title: `观察 ${index + 1}`,
      bullets: ["甲", "乙", "丙", "丁"]
    })),
    { kind: "sources", title: "来源说明" }
  ];
  const plan = finalizePresentationPlan({ entryRevision: "phase-3-rhythm", slides });
  const narrativeSkeletons = plan.slides.slice(1, 5).map((slide) => slide.resolvedLayout.visualSkeleton);

  assert.notEqual(narrativeSkeletons[0], narrativeSkeletons[2]);
  assert.ok(maximumConsecutive(narrativeSkeletons) <= 2);
});

test("split narrative layout falls back when a stacked item exceeds its character budget", () => {
  const plan = finalizePresentationPlan({
    entryRevision: "phase-3-text-capacity",
    slides: [{
      kind: "bullets",
      title: "长风险说明",
      bullets: ["甲".repeat(90), "第二条", "第三条"]
    }]
  });

  assert.equal(plan.slides[0].resolvedLayout.layoutId, "bullets-list");
});

test("bullet relation only treats explicit sequence semantics as ordered", () => {
  assert.equal(presentationBulletRelation({
    title: "核心公司",
    bullets: ["甲公司完成融资", "乙公司完成融资", "丙公司完成融资"]
  }), "unordered");
  assert.equal(presentationBulletRelation({
    title: "实施步骤",
    bullets: ["1. 收集证据", "2. 核对事实", "3. 形成判断"]
  }), "ordered");
  assert.equal(presentationBulletRelation({
    title: "中外融资对比",
    bullets: ["中国偏早期", "海外偏大额"]
  }), "comparison");
  assert.equal(presentationBulletRelation({
    title: "分类口径",
    bullets: ["行业分类：按主营业务分类", "轮次分类：按融资阶段分类", "金额标准化：统一折算人民币"]
  }), "labelled");
  assert.equal(presentationBulletRelation({
    title: "核心公司分析",
    bullets: ["元川微完成融资", "进入量产验证", "雨舟科技完成融资", "赛道竞争激烈"],
    bulletGroups: [
      { id: "company-1", heading: "元川微", items: ["元川微完成融资", "进入量产验证"], continued: true },
      { id: "company-2", heading: "雨舟科技", items: ["雨舟科技完成融资", "赛道竞争激烈"], continued: true }
    ]
  }), "grouped");
});

test("labelled methodology bullets rejoin a punctuation continuation before choosing cards", () => {
  const plan = finalizePresentationPlan({
    entryRevision: "labelled-methodology",
    slides: [{
      kind: "bullets",
      title: "分类口径",
      bullets: [
        "行业分类：按主营业务分类。",
        "轮次分类：按种子轮、天使轮、成长轮、其他/未标准化、",
        "未披露轮次九类。",
        "金额标准化：统一折算人民币。"
      ]
    }]
  });

  assert.equal(plan.slides[0].resolvedLayout.layoutId, "bullets-split");
  assert.deepEqual(plan.slides[0].bullets, [
    "行业分类：按主营业务分类。",
    "轮次分类：按种子轮、天使轮、成长轮、其他/未标准化、未披露轮次九类。",
    "金额标准化：统一折算人民币。"
  ]);
});

test("layout resolver uses a grouped analysis layout for dependent paragraph fragments", () => {
  const plan = finalizePresentationPlan({
    entryRevision: "grouped-company-analysis",
    slides: [{
      kind: "bullets",
      title: "核心公司分析",
      bullets: ["元川微完成融资", "进入量产验证", "雨舟科技完成融资", "赛道竞争激烈"],
      bulletGroups: [
        { id: "company-1", heading: "元川微", items: ["元川微完成融资", "进入量产验证"], continued: true },
        { id: "company-2", heading: "雨舟科技", items: ["雨舟科技完成融资", "赛道竞争激烈"], continued: true }
      ]
    }]
  });

  assert.equal(plan.slides[0].resolvedLayout.layoutId, "bullets-grouped");
});

test("continuation pages preserve their group layout while unrelated groups can change rhythm", () => {
  const plan = finalizePresentationPlan({
    entryRevision: "phase-3-continuation",
    slides: [
      { kind: "cover", title: "测试报告" },
      {
        kind: "bullets",
        title: "同组页面",
        visualGroupId: "deal-flow",
        bullets: ["甲", "乙", "丙", "丁"]
      },
      {
        kind: "bullets",
        title: "同组页面（续）",
        visualGroupId: "deal-flow",
        continuation: true,
        bullets: ["戊", "己", "庚", "辛"]
      },
      { kind: "sources", title: "来源说明" }
    ]
  });

  assert.equal(plan.slides[1].resolvedLayout.layoutId, plan.slides[2].resolvedLayout.layoutId);
});

test("timeline and matrix require explicit structured data instead of guessing from prose", () => {
  const withoutData = normalizeFinalPresentationPlan({
    entryRevision: "phase-3-structured",
    slides: [{
      kind: "bullets",
      title: "融资历程",
      bullets: ["2025 年完成 A 轮", "2026 年完成 B 轮"],
      layoutIntent: {
        family: "timeline",
        density: "normal",
        emphasis: "comparison",
        groupId: "deal-flow",
        continuation: false
      }
    }]
  });
  const withTimeline = finalizePresentationPlan({
    entryRevision: "phase-3-timeline",
    slides: [{
      kind: "bullets",
      title: "融资历程",
      bullets: ["A 轮", "B 轮"],
      timeline: [
        { date: "2025-03", label: "完成 A 轮" },
        { date: "2026-06", label: "完成 B 轮" }
      ],
      layoutIntent: {
        family: "timeline",
        density: "normal",
        emphasis: "comparison",
        groupId: "deal-flow",
        continuation: false
      }
    }]
  });

  assert.equal(withoutData.ok, true);
  assert.equal(withoutData.plan.slides[0].resolvedLayout.family, "split");
  assert.ok(withoutData.plan.presentationWarnings.some((warning) => warning.code === "timeline_requires_structured_data"));
  assert.equal(withTimeline.slides[0].resolvedLayout.layoutId, "timeline-native");
});

test("ranking tables use a distinct template without changing visible table facts", () => {
  const result = resolvePresentationLayout({
    kind: "table",
    headers: ["排名", "公司", "金额"],
    rows: [["1", "甲公司", "6亿元"]],
    layoutIntent: { family: "table-dominant", density: "normal", emphasis: "comparison" }
  }, { slideIndex: 0, recentSkeletons: [] });

  assert.equal(result.ok, true);
  assert.equal(result.layout.id, "table-ranking");
});

test("final presentation planning fails through Result when slides are malformed", () => {
  const result = normalizeFinalPresentationPlan({ title: "缺少 slides" });

  assert.equal(result.ok, false);
  assert.match(result.error, /requires a plan with slides/);
});

function maximumConsecutive(values) {
  let maximum = 0;
  let current = 0;
  let previous = "";
  for (const value of values) {
    current = value === previous ? current + 1 : 1;
    maximum = Math.max(maximum, current);
    previous = value;
  }
  return maximum;
}
