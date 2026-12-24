"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildVcFallbackPresentationPlan
} = require("../report/pptx/entry-presentation-vc-fallback-plan-builder.js");

test("VC fallback keeps the end-of-report investment view and risks for long monthly reports", () => {
  const titles = [
    "摘要", "数据来源与采集范围", "主要偏差与局限", "总体情况", "赛道分布",
    "代表性大额融资", "投资方结构", "医疗器械（23起）", "创新药（16起）", "AI医疗（13起）",
    "轮次结构总览", "关键观察", "行业与轮次交叉分析", "金额区间分布", "资本集中度",
    "活跃医疗投资机构", "规模与结构对比", "细分赛道对比", "监管环境对比",
    "大额融资 Top 10（按标准化金额排序）", "临床商业化关键观察", "未来一个月观察",
    "待核验样本", "未披露金额样本", "其他风险提示"
  ];
  const repeated = titles.flatMap((title) => Array.from({ length: 3 }, (_value, index) => ({
    kind: "bullets",
    baseTitle: title,
    title: index ? `${title}（续）` : title,
    bullets: [title]
  })));
  const plan = buildVcFallbackPresentationPlan({
    title: "医疗行业投融资月报",
    slides: [
      { kind: "cover", title: "医疗行业投融资月报" },
      ...repeated,
      { kind: "sources", title: "来源说明" }
    ]
  });
  const serialized = plan.slides.map((slide) => slide.title).join("\n");

  assert.ok(plan.slides.length <= 30);
  assert.equal(plan.schemaVersion, 3);
  assert.ok(plan.slides.every((slide) => /^slide-[0-9a-f]{16}$/.test(slide.slideId)));
  assert.match(serialized, /摘要/);
  assert.match(serialized, /轮次结构总览/);
  assert.match(serialized, /资本集中度/);
  assert.match(serialized, /大额融资 Top 10/);
  assert.match(serialized, /临床商业化关键观察/);
  assert.match(serialized, /未来一个月观察/);
  assert.match(serialized, /数据核验与反证条件/);
  assert.ok(plan.slides.filter((slide) => slide.baseTitle === "大额融资 Top 10（按标准化金额排序）").length <= 2);
  assert.ok(plan.slides.filter((slide) => slide.kind === "bullets")
    .flatMap((slide) => slide.bullets || [])
    .every((bullet) => bullet.length <= 87));
  assert.equal(plan.slides.at(-1).kind, "sources");
});

test("VC fallback folds table lead-ins into data pages and merges sparse regional content", () => {
  const plan = buildVcFallbackPresentationPlan({
    title: "医疗行业投融资月报",
    slides: [
      { kind: "cover", title: "医疗行业投融资月报" },
      {
        kind: "bullets",
        baseTitle: "总体情况",
        title: "总体情况",
        sectionTitle: "中国医疗融资概览",
        bullets: ["中国共 10 起融资，披露金额 8 起。"]
      },
      {
        kind: "bullets",
        baseTitle: "赛道分布",
        title: "赛道分布",
        sectionTitle: "中国医疗融资概览",
        bullets: ["中国融资事件的赛道分布如下："]
      },
      {
        kind: "table",
        baseTitle: "赛道分布",
        title: "赛道分布",
        sectionTitle: "中国医疗融资概览",
        headers: ["赛道", "事件数"],
        rows: [["医疗器械", "6"]]
      },
      {
        kind: "bullets",
        baseTitle: "总体情况",
        title: "总体情况（续）",
        sectionTitle: "海外医疗融资概览",
        bullets: ["海外共 12 起融资，披露金额 11 起。"]
      },
      {
        kind: "table",
        baseTitle: "赛道分布",
        title: "赛道分布",
        sectionTitle: "海外医疗融资概览",
        headers: ["赛道", "事件数"],
        rows: [["创新药", "7"]]
      },
      ...["医疗器械（6起）", "创新药（7起）", "AI医疗（4起）"].map((title) => ({
        kind: "bullets",
        baseTitle: title,
        title,
        sectionTitle: "医疗细分赛道趋势",
        bullets: [`${title}保持活跃。`]
      })),
      { kind: "sources", title: "来源说明" }
    ]
  });

  const overview = plan.slides.find((slide) => slide.title === "中外医疗融资总体情况");
  const tables = plan.slides.filter((slide) => slide.kind === "table");
  const sectors = plan.slides.find((slide) => /医疗细分赛道：/.test(slide.title));

  assert.equal(overview.bullets.length, 2);
  assert.deepEqual(tables.map((slide) => slide.title), ["中国赛道分布", "海外赛道分布"]);
  assert.equal(Boolean(tables[0].takeaway), false);
  assert.equal(sectors.bullets.length, 3);
  assert.equal(plan.slides.some((slide) => slide.kind === "bullets" && slide.title === "中国赛道分布"), false);
});

test("VC fallback recombines numbered insight continuations before compaction", () => {
  const plan = buildVcFallbackPresentationPlan({
    title: "医疗行业投融资月报",
    slides: [
      { kind: "cover", title: "医疗行业投融资月报" },
      {
        kind: "bullets",
        baseTitle: "关键观察",
        title: "关键观察",
        bullets: [
          "1. 放射性药物成为本月技术主题，",
          "其热度与审评加速密切相关。",
          "2. AI医疗开始进入付费阶段，",
          "商业模式由软件销售转向按价值付费。"
        ]
      },
      { kind: "sources", title: "来源说明" }
    ]
  });

  const slide = plan.slides.find((item) => item.kind === "bullets");
  assert.equal(slide.bullets.length, 2);
  assert.match(slide.bullets[0], /审评加速/);
  assert.match(slide.bullets[1], /按价值付费/);
});

test("VC fallback shortens enumerated section titles without changing their points", () => {
  const plan = buildVcFallbackPresentationPlan({
    title: "AI 行业周报",
    slides: [
      { kind: "cover", title: "AI 行业周报" },
      {
        kind: "bullets",
        baseTitle: "技术路线与产品趋势",
        title: "技术路线与产品趋势：1. 推理硬件、2. Agent、3. 模型效率等",
        bullets: ["1. 推理硬件进入专用化阶段。", "2. Agent进入生产环境。"]
      },
      { kind: "sources", title: "来源说明" }
    ]
  });

  const slide = plan.slides.find((item) => item.kind === "bullets");
  assert.equal(slide.title, "技术路线与产品趋势");
  assert.deepEqual(slide.bullets, ["1. 推理硬件进入专用化阶段。", "2. Agent进入生产环境。"]);
});

test("VC fallback keeps merged section titles concise", () => {
  const plan = buildVcFallbackPresentationPlan({
    title: "AI 行业周报",
    slides: [
      { kind: "cover", title: "AI 行业周报" },
      ...["1. 推理硬件", "2. Agent", "3. 模型效率"].map((title) => ({
        kind: "bullets",
        baseTitle: title,
        title,
        sectionTitle: "技术路线与产品趋势",
        bullets: [`${title}进入验证阶段。`]
      })),
      { kind: "sources", title: "来源说明" }
    ]
  });

  const slide = plan.slides.find((item) => item.kind === "bullets");
  assert.equal(slide.title, "技术路线与产品趋势");
  assert.equal(slide.bullets.length, 3);
});

test("VC fallback groups financing company inventories into compact comparison tables", () => {
  const companySlide = (region, index) => ({
    kind: "bullets",
    baseTitle: `${index}. 公司${index}——A轮融资${index}000万元`,
    title: `${index}. 公司${index}——A轮融资${index}000万元`,
    sectionTitle: `${region}医疗融资公司`,
    bullets: [
      "融资日期：2026年7月22日",
      "轮次：A轮",
      `金额：${index}000万元`,
      `投资方：机构${index}、产业资本${index}`
    ]
  });
  const plan = buildVcFallbackPresentationPlan({
    title: "医疗行业周报",
    slides: [
      { kind: "cover", title: "医疗行业周报" },
      ...Array.from({ length: 6 }, (_value, index) => companySlide("中国", index + 1)),
      ...Array.from({ length: 4 }, (_value, index) => companySlide("海外", index + 7)),
      { kind: "sources", title: "来源说明" }
    ]
  });
  const tables = plan.slides.filter((slide) => slide.kind === "table");

  assert.deepEqual(tables.map((slide) => slide.title), [
    "中国融资交易概览",
    "中国融资交易概览（续）",
    "海外融资交易概览"
  ]);
  assert.deepEqual(tables.map((slide) => slide.rows.length), [3, 3, 4]);
  assert.deepEqual(tables[0].headers, ["公司", "轮次", "金额", "投资方"]);
  assert.equal(plan.slides.some((slide) => /^\d+[.、]/.test(slide.title)), false);
});

test("VC fallback removes ordinal-looking labels and distinguishes continuation titles", () => {
  const plan = buildVcFallbackPresentationPlan({
    title: "医疗行业周报",
    slides: [
      { kind: "cover", title: "医疗行业周报" },
      { kind: "bullets", title: "重点公司1：Coultreon", bullets: ["值得关注。"] },
      { kind: "table", title: "风险与待核验信息", headers: ["公司", "风险"], rows: [["甲", "待核验"]] },
      { kind: "table", title: "风险与待核验信息", headers: ["公司", "问题"], rows: [["乙", "未披露"]] },
      { kind: "sources", title: "来源说明" }
    ]
  });

  assert.ok(plan.slides.some((slide) => slide.title === "重点公司：Coultreon"));
  assert.ok(plan.slides.some((slide) => slide.title === "风险与待核验信息（续）"));
});

test("VC fallback balances short table continuations and keeps the note on the first page", () => {
  const plan = buildVcFallbackPresentationPlan({
    title: "医疗行业投融资月报",
    slides: [
      { kind: "cover", title: "医疗行业投融资月报" },
      {
        kind: "table",
        baseTitle: "待核验样本",
        title: "待核验样本",
        takeaway: "真实性和金额仍需进一步确认。",
        headers: ["公司", "披露信息", "风险说明"],
        rows: Array.from({ length: 7 }, (_value, index) => [
          `公司 ${index + 1}`,
          "金额与投资方待核验",
          "公开渠道信息有限，需进一步确认".repeat(2)
        ])
      },
      { kind: "sources", title: "来源说明" }
    ]
  });

  const tables = plan.slides.filter((slide) => slide.kind === "table");
  assert.deepEqual(tables.map((slide) => slide.rows.length), [4, 3]);
  assert.equal(Boolean(tables[0].takeaway), true);
  assert.equal(Boolean(tables[1].takeaway), false);
});

test("VC weekly fallback uses a compact data-led storyboard", () => {
  const events = [
    ["中国公司甲", "china"],
    ["中国公司乙", "china"],
    ["海外公司甲", "overseas"],
    ["海外公司乙", "overseas"]
  ].map(([company, region], index) => ({
    company,
    region,
    round: "A轮",
    amountLabel: `${index + 1}亿元`,
    direction: "行业应用",
    disclosed: true,
    evidenceSnippets: [`${company}完成融资。`],
    factIds: [`fact-${index + 1}`]
  }));
  const dataset = {
    kind: "weekly-financing",
    events,
    summary: {
      eventCount: 4,
      chinaCount: 2,
      overseasCount: 2,
      disclosureRate: 100,
      factIds: events.flatMap((event) => event.factIds)
    },
    metrics: [
      { id: "events", label: "融资事件", value: "4 起" },
      { id: "rate", label: "披露率", value: "100%" }
    ],
    visuals: [
      { id: "region", title: "区域事件分布", chartType: "bar", series: [{ name: "事件", values: [2, 2] }] },
      { id: "round", title: "轮次事件分布", chartType: "bar", series: [{ name: "事件", values: [4] }] }
    ],
    facts: events.map((event) => ({
      id: event.factIds[0],
      evidenceSnippet: event.evidenceSnippets[0]
    }))
  };
  const plan = buildVcFallbackPresentationPlan({
    title: "AI 行业周报",
    slides: [
      { kind: "cover", title: "AI 行业周报" },
      { kind: "bullets", title: "本周市场概览", bullets: ["融资保持活跃。"] },
      { kind: "bullets", title: "投资启示", bullets: ["关注商业化确定性。"] },
      { kind: "sources", title: "来源说明" }
    ]
  }, { dataset, maximumSlides: 16 });

  assert.ok(plan.slides.length <= 16);
  assert.ok(plan.slides.some((slide) => slide.kind === "metrics"));
  assert.ok(plan.slides.some((slide) => slide.kind === "chart"));
  assert.equal(plan.slides.filter((slide) => slide.kind === "table").length, 2);
  assert.equal(plan.slides.at(-1).kind, "sources");
});
