"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  composeVcStorySlides
} = require("../report/pptx/entry-presentation-vc-storyboard-builder.js");
const {
  VC_PRESENTATION_DESIGN_PLAYBOOK
} = require("../report/pptx/presentation-vc-design-playbook.js");
const {
  composeFallbackStoryboard,
  fallbackNarrativeRole
} = require("../report/pptx/entry-presentation-fallback-storyboard-builder.js");

test("VC storyboard combines authoritative analytics with a bounded AI narrative", () => {
  const events = [
    event("甲公司", "china", "A轮", "1亿元", "创新药"),
    event("乙公司", "china", "B轮", "未披露", "医疗AI", false),
    event("Alpha", "overseas", "Series A", "2000万美元", "诊断"),
    event("Beta", "overseas", "Seed", "500万美元", "医疗AI")
  ];
  const dataset = {
    kind: "weekly-financing",
    summary: { eventCount: 4, chinaCount: 2, overseasCount: 2, disclosedCount: 3, undisclosedCount: 1, disclosureRate: 75, factIds: ["summary"] },
    metrics: [{ id: "event-count", label: "融资事件", value: "4 起", detail: "中国 2 · 海外 2", colorRole: "navy" }],
    visuals: [
      { id: "region", title: "中外事件数量持平", takeaway: "各 2 起", chartType: "bar", series: [{ name: "事件", labels: ["中国", "海外"], values: [2, 2] }], factIds: [] },
      { id: "sector", title: "医疗AI最密集", takeaway: "逐笔统计", chartType: "bar", series: [{ name: "事件", labels: ["医疗AI", "创新药"], values: [2, 1] }], factIds: [] }
    ],
    events,
    facts: []
  };
  const slides = composeVcStorySlides({
    cover: { kind: "cover", title: "医疗周报" },
    aiSlides: [
      { kind: "metrics", title: "AI 重复数据页" },
      { kind: "deal", company: "Alpha", title: "Alpha", thesis: "平台型机会" },
      { kind: "bullets", role: "implication", title: "投资启示", bullets: ["继续跟踪"] },
      { kind: "bullets", role: "implication", title: "投资启示二", bullets: ["验证支付路径"] },
      { kind: "bullets", role: "risk", title: "风险", bullets: ["金额未披露"] },
      { kind: "bullets", role: "risk", title: "口径核验", bullets: ["分类口径不一致"] }
    ],
    sourceSlides: [{ kind: "sources", title: "来源说明" }],
    dataset,
    maximum: 30
  });

  assert.equal(slides[0].kind, "cover");
  assert.equal(slides.at(-1).kind, "sources");
  assert.equal(slides.filter((slide) => slide.kind === "section").length, 3);
  assert.deepEqual(
    slides.filter((slide) => slide.kind === "section").map((slide) => slide.title),
    VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections.map((section) => section.title)
  );
  assert.equal(slides.filter((slide) => slide.kind === "chart").length, 2);
  assert.equal(slides.filter((slide) => slide.kind === "metrics").length, 1);
  assert.equal(slides.filter((slide) => slide.kind === "table").length, 2);
  assert.equal(slides.find((slide) => slide.kind === "deal").colorRole, "overseas");
  assert.equal(slides.some((slide) => slide.title === "AI 重复数据页"), false);
  assert.equal(slides.filter((slide) => slide.role === "risk").length, 1);
  assert.equal(slides.filter((slide) => slide.role === "implication").length, 2);
  assert.deepEqual(slides.find((slide) => slide.role === "risk").bullets, ["金额未披露", "分类口径不一致"]);
  assert.equal(slides.at(-2).role, "risk");
  assert.ok(slides.length <= 30);
});

test("VC storyboard enriches sparse weekly datasets without pretending one deal is a trend", () => {
  const singleEvent = event("瀚越高新材料", "china", "Pre-A轮", "数千万元", "一次性解决方案");
  const dataset = {
    kind: "weekly-financing",
    summary: {
      eventCount: 1,
      chinaCount: 1,
      overseasCount: 0,
      disclosedCount: 1,
      undisclosedCount: 0,
      disclosureRate: 100,
      factIds: ["summary"]
    },
    metrics: [
      { id: "event-count", label: "融资事件", value: "1 起", detail: "中国 1 · 海外 0", colorRole: "navy" }
    ],
    visuals: [{
      id: "region",
      title: "本周可核验交易仅来自中国",
      takeaway: "中国 1 起，海外 0 起。",
      chartType: "bar",
      series: [{ name: "事件", labels: ["中国", "海外"], values: [1, 0] }],
      factIds: ["summary"]
    }],
    events: [singleEvent],
    facts: []
  };
  const aiSlides = [
    { kind: "deal", role: "deal", company: "瀚越高新材料", title: "唯一交易指向上游耗材", thesis: "国产替代逻辑需要产品验证" },
    { kind: "thesis", role: "market", title: "单周样本不足以确认长期趋势", statement: "当前只能识别候选方向", support: ["后续样本仍需验证"] },
    { kind: "bullets", role: "trend", title: "资本开始关注供应链能力", bullets: ["国产替代和供应链安全构成候选驱动"] },
    { kind: "bullets", role: "implication", title: "产品稳定性决定商业化上限", bullets: ["药企验证应成为投资判断前置条件"] },
    { kind: "bullets", role: "implication", title: "本地交付可能形成差异化", bullets: ["交付速度和质量体系需要同时验证"] },
    { kind: "bullets", role: "implication", title: "赢家需要跨过客户认证门槛", bullets: ["赛道逻辑不能替代公司壁垒"] },
    { kind: "bullets", role: "risk", title: "风险", bullets: ["精确金额仍待核验"] }
  ];

  const slides = composeVcStorySlides({
    cover: { kind: "cover", title: "医疗周报" },
    aiSlides,
    sourceSlides: [{ kind: "sources", title: "来源说明" }],
    dataset,
    maximum: 20
  });

  assert.equal(slides[0].kind, "cover");
  assert.equal(slides.at(-1).kind, "sources");
  assert.equal(slides.filter((slide) => slide.kind === "metrics").length, 1);
  assert.equal(slides.filter((slide) => slide.kind === "chart").length, 1);
  assert.equal(slides.filter((slide) => slide.kind === "table").length, 1);
  assert.equal(slides.filter((slide) => slide.kind === "deal").length, 1);
  assert.equal(slides.filter((slide) => slide.role === "implication").length, 3);
  assert.equal(slides.filter((slide) => slide.role === "risk").length, 1);
  assert.equal(slides.some((slide) => slide.kind === "section"), false);
  assert.equal(slides.at(-2).role, "risk");
});

test("v2 industry weekly storyboard puts investment judgment before market and deal evidence", () => {
  const dataset = {
    kind: "weekly-financing",
    research: { mode: "industry_research", coreConclusion: "行业判断" },
    summary: { eventCount: 1, chinaCount: 1, overseasCount: 0, disclosureRate: 100, factIds: [] },
    metrics: [],
    visuals: [],
    events: [event("星火智能", "china", "A轮", "1亿元", "Agent")],
    facts: []
  };
  const slides = composeVcStorySlides({
    cover: { kind: "cover", title: "AI 行业周报" },
    aiSlides: [
      { kind: "thesis", role: "market", title: "核心行业判断", statement: "竞争重心转向工作流" },
      { kind: "bullets", role: "implication", title: "机会地图", bullets: ["验证推理基础设施"] },
      { kind: "deal", company: "星火智能", title: "公司证据" },
      { kind: "bullets", role: "risk", title: "反向证据", bullets: ["调用量未增长"] }
    ],
    sourceSlides: [{ kind: "sources", title: "来源说明" }],
    dataset,
    maximum: 20
  });

  const sectionTitles = slides.filter((slide) => slide.kind === "section").map((slide) => slide.title);
  assert.deepEqual(sectionTitles, [
    VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections[2].title,
    VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections[0].title,
    VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections[1].title
  ]);
  assert.ok(slides.findIndex((slide) => slide.title === "核心行业判断") < slides.findIndex((slide) => slide.kind === "metrics"));
  assert.ok(slides.findIndex((slide) => slide.title === "机会地图") < slides.findIndex((slide) => slide.title === "公司证据"));
  assert.equal(slides.at(-2).title, "反向证据");
  assert.equal(slides.at(-1).kind, "sources");
});

test("deterministic fallback keeps v2 industry ordering for sparse reports", () => {
  const dataset = {
    kind: "weekly-financing",
    research: { mode: "industry_research", coreConclusion: "竞争重心转向工作流" },
    summary: { eventCount: 1, chinaCount: 1, overseasCount: 0, disclosureRate: 100, factIds: [] },
    metrics: [],
    visuals: [],
    events: [event("星火智能", "china", "A轮", "1亿元", "Agent")],
    facts: []
  };
  const slides = composeFallbackStoryboard({
    cover: { kind: "cover", title: "AI 行业周报" },
    contentSlides: [
      { kind: "bullets", title: "本周核心行业判断", bullets: ["竞争重心转向工作流"] },
      { kind: "bullets", title: "行业阶段与关键变量", bullets: ["进入生产验证阶段"] },
      { kind: "bullets", title: "行业机会地图", bullets: ["优先验证推理基础设施"] },
      { kind: "bullets", title: "反向证据与证伪指标", bullets: ["调用量没有增长"] }
    ],
    sourceSlides: [{ kind: "sources", title: "来源说明" }],
    dataset,
    maximumSlides: 20
  });

  assert.equal(fallbackNarrativeRole({ title: "本周核心行业判断" }), "market");
  assert.equal(fallbackNarrativeRole({ title: "行业阶段与关键变量" }), "trend");
  assert.equal(fallbackNarrativeRole({ title: "行业机会地图" }), "implication");
  assert.equal(fallbackNarrativeRole({ title: "反向证据与证伪指标" }), "risk");
  assert.ok(slides.findIndex((slide) => slide.title === "本周核心行业判断") < slides.findIndex((slide) => slide.kind === "metrics"));
  assert.equal(slides.at(-2).title, "反向证据与证伪指标");
  assert.equal(slides.at(-1).kind, "sources");
});

function event(company, region, round, amountLabel, direction, disclosed = true) {
  return {
    company,
    region,
    round,
    amountLabel,
    direction,
    disclosed,
    evidenceSnippets: [`${company} | ${round} | ${amountLabel} | ${direction}`],
    factIds: []
  };
}
