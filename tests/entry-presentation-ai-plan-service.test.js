"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createEntryPresentationAiPlanService
} = require("../report/pptx/entry-presentation-ai-plan-service.js");
const {
  normalizeAiPresentationPlan,
  VC_PRESENTATION_PROFILE
} = require("../report/pptx/entry-presentation-ai-plan-schema.js");
const {
  createEntryPresentationService,
  WEEKLY_FALLBACK_MAXIMUM_SLIDES
} = require("../report/pptx/entry-presentation-service.js");
const {
  buildEntryPresentationPlan
} = require("../report/pptx/entry-presentation-plan-builder.js");
const {
  buildEntryPresentationSourceDocument
} = require("../report/pptx/entry-presentation-source-document.js");

function reportEntry(overrides = {}) {
  return {
    id: "weekly_healthcare",
    title: "医疗行业周报",
    type: "速递",
    status: "已发布",
    renderMode: "markdown",
    updatedAt: "2026-08-01T00:00:00.000Z",
    summary: "本周医疗融资呈现创新药与医疗 AI 双主线。",
    companyIntro: [
      "# 医疗行业周报",
      "## 市场概览",
      "本周共发生17起融资事件，披露总额约46.73亿元人民币。[S1]",
      "## 赛道变化",
      "创新药、细胞疗法与医疗AI构成本周主要融资方向。[S2]",
      "## 重点交易",
      "清普生物完成约6亿元人民币C轮融资。[S3]",
      "## 海外市场",
      "Coultreon Biopharma完成1.25亿美元Series A融资。[S4]",
      "## 投资启示",
      "临床后期资产和平台型医疗AI公司更受资本关注。[S5]",
      "## 风险",
      "部分融资金额未披露，样本统计仍可能变化。[S6]"
    ].join("\n\n"),
    sourceIds: [],
    ...overrides
  };
}

function aiSlides() {
  const definitions = [
    ["本周判断", "本周共发生17起融资事件，披露总额约46.73亿元人民币。[S1]"],
    ["资金仍集中在创新药与医疗AI", "创新药、细胞疗法与医疗AI构成本周主要融资方向。[S2]"],
    ["清普生物是本周国内最大额交易", "清普生物完成约6亿元人民币C轮融资。[S3]"],
    ["海外大额融资聚焦免疫疾病", "Coultreon Biopharma完成1.25亿美元Series A融资。[S4]"],
    ["资本偏好正在向确定性靠拢", "临床后期资产和平台型医疗AI公司更受资本关注。[S5]"],
    ["未披露金额限制了横向比较", "部分融资金额未披露，样本统计仍可能变化。[S6]"]
  ];
  return definitions.map(([title, evidence]) => ({
    kind: "bullets",
    title,
    bullets: [evidence],
    evidenceSnippets: [evidence],
    evidenceRefs: [evidence.match(/\[S\d+\]/)?.[0]]
  }));
}

function investmentDossier() {
  return {
    centralThesis: {
      kind: "inference",
      claim: "医疗资本正在回到临床确定性",
      investorMeaning: "临床与商业化证据将决定项目优先级",
      evidenceSnippets: ["临床后期资产和平台型医疗AI公司更受资本关注。[S5]"],
      evidenceRefs: ["[S5]"]
    },
    drivers: [{
      kind: "fact",
      claim: "创新药、细胞疗法与医疗AI构成主要方向",
      investorMeaning: "资金仍围绕临床和效率工具配置",
      evidenceSnippets: ["创新药、细胞疗法与医疗AI构成本周主要融资方向。[S2]"],
      evidenceRefs: ["[S2]"]
    }],
    implications: [{
      kind: "inference",
      claim: "优先比较临床后期资产和平台型医疗AI",
      investorMeaning: "项目筛选应前置验证确定性证据",
      evidenceSnippets: ["临床后期资产和平台型医疗AI公司更受资本关注。[S5]"],
      evidenceRefs: ["[S5]"]
    }],
    counterSignals: [{
      kind: "context",
      claim: "未披露金额限制了横向比较",
      investorMeaning: "本周资本结构结论仍需后续样本验证",
      evidenceSnippets: ["部分融资金额未披露，样本统计仍可能变化。[S6]"],
      evidenceRefs: ["[S6]"]
    }]
  };
}

test("AI presentation planner produces evidence-bound VC slide plans", async () => {
  let prompt = "";
  const service = createEntryPresentationAiPlanService({
    now: () => "2026-08-01T08:00:00.000Z",
    structuredJsonModelService: {
      generateJson: async (request) => {
        if (request.operation === "entry_presentation_investment_insight_extraction") {
          return { ok: true, model: "mock-model", value: investmentDossier() };
        }
        prompt = request.prompt;
        return {
          ok: true,
          model: "mock-model",
          value: { centralTakeaway: "医疗资本正在回到临床确定性。", slides: aiSlides() }
        };
      }
    }
  });
  const entry = reportEntry();
  const basisPlan = {
    title: entry.title,
    entryType: entry.type,
    generatedAt: "2026-08-01T08:00:00.000Z",
    slides: [
      { kind: "cover", title: entry.title },
      { kind: "sources", title: "来源说明", sources: [] }
    ]
  };

  const result = await service.createPlan({ entry, state: { entries: [], sources: [] }, basisPlan });

  assert.equal(result.ok, true);
  assert.equal(result.plan.profile, VC_PRESENTATION_PROFILE);
  assert.equal(result.plan.schemaVersion, 3);
  assert.equal(result.plan.designPlaybookVersion, "vc-engineer-notebook-8");
  assert.equal(result.plan.planningMode, "structured-ai");
  assert.equal(result.plan.slides.length, 8);
  assert.ok(result.plan.slides.every((slide) => /^slide-[0-9a-f]{16}$/.test(slide.slideId)));
  assert.ok(result.plan.slides.every((slide) => slide.layoutIntent?.groupId === slide.visualGroupId));
  assert.match(prompt, /本周共发生17起融资事件/);
  assert.match(prompt, /evidenceSnippets/);
  assert.match(prompt, /设计规范版本：vc-engineer-notebook-8/);
  assert.match(prompt, /最多 44 个视觉单位/);
  assert.match(prompt, /title 与 statement 必须分层表达/);
  assert.match(prompt, /数字比较优先图表/);
  assert.match(prompt, /layoutIntent 只能从给定枚举中选择/);
  assert.match(prompt, /禁止输出坐标、字号、颜色、HTML/);
  assert.match(prompt, /目标是把输入的“医疗行业周报”报告/);
  assert.match(prompt, /禁止把医疗、AI 或其他行业示例带入不相关的报告/);
  assert.match(prompt, /带证据的投资信息档案/);
  assert.match(prompt, /医疗资本正在回到临床确定性/);
  assert.equal(result.investmentInsightCount, 4);
});

test("AI presentation planner repairs an evidence-invalid first draft automatically", async () => {
  const prompts = [];
  const service = createEntryPresentationAiPlanService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        prompts.push(request.prompt);
        if (request.operation === "entry_presentation_investment_insight_extraction") {
          return { ok: true, model: "mock-model", value: investmentDossier() };
        }
        if (request.operation === "entry_presentation_plan") {
          return {
            ok: true,
            model: "mock-model",
            value: {
              slides: Array.from({ length: 6 }, (_value, index) => ({
                kind: "bullets",
                title: `无证据结论 ${index + 1}`,
                bullets: ["材料没有支持"],
                evidenceSnippets: ["并不存在的证据"]
              }))
            }
          };
        }
        return {
          ok: true,
          model: "mock-model",
          value: { centralTakeaway: "修复后的判断", slides: aiSlides() }
        };
      }
    }
  });
  const entry = reportEntry();
  const basisPlan = buildEntryPresentationPlan(entry, { entries: [entry], sources: [] });

  const result = await service.createPlan({ entry, state: { entries: [entry], sources: [] }, basisPlan });

  assert.equal(result.ok, true);
  assert.equal(result.plan.planningMode, "structured-ai");
  assert.equal(prompts.length, 3);
  assert.match(prompts[2], /事实修复编辑/);
  assert.match(prompts[2], /当前规划未通过质量门/);
});

test("presentation source keeps late investment and risk evidence in long monthly reports", () => {
  const denseMarketSections = Array.from({ length: 40 }, (_value, index) => [
    `## 市场分段 ${index + 1}`,
    `市场证据 ${index + 1}：本段只用于构造长月报输入。`
  ].join("\n\n"));
  const entry = reportEntry({
    title: "医疗行业投融资月度趋势观察",
    companyIntro: [
      "# 医疗行业投融资月度趋势观察",
      "# 摘要",
      `月报摘要证据。${Array.from({ length: 30 }, (_value, index) => `摘要背景句 ${index + 1}。`).join("")}月报摘要结尾证据必须保留。`,
      "# 市场结构",
      ...denseMarketSections,
      "# 重点交易与投资判断",
      "后半部分投资判断证据必须保留。",
      "# 风险与待核验信息",
      "结尾风险证据必须保留。"
    ].join("\n\n")
  });

  const sourceDocument = buildEntryPresentationSourceDocument(entry, { entries: [entry], sources: [] });

  assert.match(sourceDocument.sourceText, /月报摘要证据/);
  assert.match(sourceDocument.sourceText, /月报摘要结尾证据必须保留/);
  assert.match(sourceDocument.sourceText, /后半部分投资判断证据必须保留/);
  assert.match(sourceDocument.sourceText, /结尾风险证据必须保留/);
  assert.ok(sourceDocument.sections.length < 36);
});

test("AI presentation schema rejects ungrounded slide inventories", () => {
  const entry = reportEntry();
  const result = normalizeAiPresentationPlan({
    slides: Array.from({ length: 6 }, (_value, index) => ({
      kind: "bullets",
      title: `虚构结论 ${index + 1}`,
      bullets: ["未经材料支持的判断"],
      evidenceSnippets: ["这段证据并不存在于输入材料"]
    }))
  }, {
    entry,
    sourceDocument: { sourceText: entry.companyIntro, references: {} },
    basisPlan: { slides: [{ kind: "sources", title: "来源说明", sources: [] }] }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /有效内容页不足/);
});

test("AI presentation schema rejects titles that cannot remain on one line", () => {
  const entry = reportEntry();
  const state = { entries: [entry], sources: [] };
  const sourceDocument = buildEntryPresentationSourceDocument(entry, state);
  const basisPlan = buildEntryPresentationPlan(entry, state);
  const slides = aiSlides().map((slide) => ({
    ...slide,
    title: "本周医疗融资继续呈现创新药细胞疗法医疗人工智能与高端器械多条主线共同发展的结构性变化"
  }));

  const result = normalizeAiPresentationPlan({ slides }, { entry, sourceDocument, basisPlan });

  assert.equal(result.ok, false);
  assert.match(result.error, /有效内容页不足/);
});

test("AI presentation schema removes duplicated thesis statements without losing support", () => {
  const entry = reportEntry();
  const state = { entries: [entry], sources: [] };
  const sourceDocument = buildEntryPresentationSourceDocument(entry, state);
  const basisPlan = buildEntryPresentationPlan(entry, state);
  const thesis = {
    kind: "thesis",
    role: "market",
    title: "资本回到临床确定性",
    statement: "资本回到临床确定性。",
    support: [
      "临床后期资产和平台型医疗AI公司更受资本关注。[S5]",
      "部分融资金额未披露，样本统计仍可能变化。[S6]"
    ],
    evidenceSnippets: [
      "临床后期资产和平台型医疗AI公司更受资本关注。[S5]",
      "部分融资金额未披露，样本统计仍可能变化。[S6]"
    ]
  };

  const result = normalizeAiPresentationPlan({ slides: [thesis, ...aiSlides()] }, {
    entry,
    sourceDocument,
    basisPlan
  });
  const normalized = result.plan.slides.find((slide) => slide.kind === "thesis");

  assert.equal(result.ok, true);
  assert.equal(normalized.statement, "临床后期资产和平台型医疗AI公司更受资本关注。[S5]");
  assert.deepEqual(normalized.support, ["部分融资金额未披露，样本统计仍可能变化。[S6]"]);
});

test("AI presentation evidence matching ignores internal markdown link targets", () => {
  const entry = reportEntry({
    companyIntro: [
      "# 医疗行业周报",
      "## 市场概览",
      "本周共发生17起融资事件，披露总额约46.73亿元人民币。[S1]",
      "## 国内交易",
      "[清普生物](/?view=wiki&entry=entry_internal_id)完成约6亿元人民币C轮融资。[S2]",
      "## 海外交易",
      "[Coultreon Biopharma](/?view=us&usCompany=company_internal_id)完成1.25亿美元Series A融资。[S3]",
      "## 赛道变化",
      "创新药、细胞疗法与医疗AI构成本周主要融资方向。[S4]",
      "## 投资启示",
      "临床后期资产和平台型医疗AI公司更受资本关注。[S5]",
      "## 风险",
      "部分融资金额未披露，样本统计仍可能变化。[S6]"
    ].join("\n\n")
  });
  const state = { entries: [entry], sources: [] };
  const sourceDocument = buildEntryPresentationSourceDocument(entry, state);
  const basisPlan = buildEntryPresentationPlan(entry, state);
  const definitions = [
    ["市场概览", "本周共发生17起融资事件，披露总额约46.73亿元人民币。[S1]"],
    ["国内交易", "清普生物完成约6亿元人民币C轮融资。[S2]"],
    ["海外交易", "Coultreon Biopharma完成1.25亿美元Series A融资。[S3]"],
    ["赛道变化", "创新药、细胞疗法与医疗AI构成本周主要融资方向。[S4]"],
    ["投资启示", "临床后期资产和平台型医疗AI公司更受资本关注。[S5]"],
    ["风险", "部分融资金额未披露，样本统计仍可能变化。[S6]"]
  ];
  const result = normalizeAiPresentationPlan({
    slides: definitions.map(([title, evidence]) => ({
      kind: "bullets",
      title,
      bullets: [evidence],
      evidenceSnippets: [evidence]
    }))
  }, { entry, sourceDocument, basisPlan });

  assert.equal(result.ok, true);
  assert.equal(result.plan.slides.filter((slide) => slide.kind === "bullets").length, 6);
  assert.doesNotMatch(sourceDocument.sourceText, /entry_internal_id|company_internal_id/);
});

test("AI presentation schema drops charts whose values are not explicit in page evidence", () => {
  const entry = reportEntry();
  const state = { entries: [entry], sources: [] };
  const sourceDocument = buildEntryPresentationSourceDocument(entry, state);
  const basisPlan = buildEntryPresentationPlan(entry, state);
  const result = normalizeAiPresentationPlan({
    slides: [
      ...aiSlides(),
      {
        kind: "chart",
        title: "赛道融资数量",
        chartType: "bar",
        series: [{ name: "事件数", labels: ["创新药", "医疗AI"], values: [7, 5] }],
        evidenceSnippets: ["创新药、细胞疗法与医疗AI构成本周主要融资方向。[S2]"]
      }
    ]
  }, { entry, sourceDocument, basisPlan });

  assert.equal(result.ok, true);
  assert.equal(result.plan.slides.some((slide) => slide.kind === "chart"), false);
});

test("AI presentation schema removes metric cards without page-level numeric evidence", () => {
  const entry = reportEntry();
  const state = { entries: [entry], sources: [] };
  const sourceDocument = buildEntryPresentationSourceDocument(entry, state);
  const basisPlan = buildEntryPresentationPlan(entry, state);
  const result = normalizeAiPresentationPlan({
    slides: [
      ...aiSlides(),
      {
        kind: "metrics",
        title: "市场快照",
        metrics: [
          { label: "事件数", value: "17起", detail: "本周" },
          { label: "融资总额", value: "46.73亿元", detail: "已披露" },
          { label: "推算中位数", value: "约6000万元", detail: "无页内证据" }
        ],
        evidenceSnippets: ["本周共发生17起融资事件，披露总额约46.73亿元人民币。[S1]"]
      }
    ]
  }, { entry, sourceDocument, basisPlan });

  const metricsSlide = result.plan.slides.find((slide) => slide.kind === "metrics");
  assert.equal(result.ok, true);
  assert.deepEqual(metricsSlide.metrics.map((metric) => metric.value), ["17起", "46.73亿元"]);
});

test("AI presentation schema removes one unsupported numeric bullet without discarding the grounded page", () => {
  const entry = reportEntry();
  const basisPlan = buildEntryPresentationPlan(entry, { entries: [entry], sources: [] });
  const sourceDocument = buildEntryPresentationSourceDocument(entry, { entries: [entry], sources: [] });
  const slide = {
    kind: "bullets",
    role: "trend",
    title: "创新药与医疗AI仍是主要方向",
    takeaway: "未经证据支持的225个项目需要删除",
    evidenceSnippets: ["创新药、细胞疗法与医疗AI构成本周主要融资方向。[S2]"],
    bullets: [
      "创新药与医疗AI仍是主要融资方向",
      "共有225个未经材料支持的项目"
    ]
  };

  const result = normalizeAiPresentationPlan({ slides: Array.from({ length: 8 }, () => slide) }, {
    entry,
    basisPlan,
    sourceDocument
  });

  assert.equal(result.ok, true);
  const content = result.plan.slides.find((item) => item.kind === "bullets");
  assert.deepEqual(content.bullets, ["创新药与医疗AI仍是主要融资方向"]);
  assert.equal(content.takeaway, "");
});

test("AI presentation schema preserves controlled layout intent and downgrades unsafe fields", () => {
  const entry = reportEntry();
  const state = { entries: [entry], sources: [] };
  const basisPlan = buildEntryPresentationPlan(entry, state);
  const sourceDocument = buildEntryPresentationSourceDocument(entry, state);
  const slides = aiSlides();
  slides[0].layoutIntent = {
    family: "timeline",
    density: "normal",
    emphasis: "conclusion",
    groupId: "market-signal",
    continuation: false
  };
  slides[1].layoutIntent = {
    family: "absolute-positioned",
    density: "tiny",
    emphasis: "data",
    groupId: "某公司9亿元融资",
    x: 2.4,
    color: "FF0000"
  };

  const result = normalizeAiPresentationPlan({ slides }, { entry, basisPlan, sourceDocument });
  const contentSlides = result.plan.slides.filter((slide) => slide.kind === "bullets");

  assert.equal(result.ok, true);
  assert.equal(contentSlides[0].layoutIntent.family, "timeline");
  assert.equal(contentSlides[0].visualGroupId, "market-signal");
  assert.equal(contentSlides[1].layoutIntent.family, "split");
  assert.equal("x" in contentSlides[1].layoutIntent, false);
  assert.equal("color" in contentSlides[1].layoutIntent, false);
  assert.ok(result.plan.presentationWarnings.some((item) => item.code === "unknown_layout_fields_removed"));
});

test("entry presentation service caches successful AI plans and caps fallback reports", async () => {
  const entry = reportEntry();
  let aiCalls = 0;
  const service = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({ entry, state: { entries: [], sources: [] } }),
    aiPlanService: {
      createPlan: async ({ basisPlan }) => {
        aiCalls += 1;
        return {
          ok: true,
          model: "mock",
          investmentInsightCount: 8,
          insightWarning: "",
          plan: { ...basisPlan, profile: VC_PRESENTATION_PROFILE, planningMode: "structured-ai" }
        };
      }
    }
  });

  const first = await service.prepareEntryPresentation(entry.id);
  const second = await service.prepareEntryPresentation(entry.id);
  const forced = await service.prepareEntryPresentation(entry.id, { force: true });

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(forced.ok, true);
  assert.equal(aiCalls, 2);
  assert.equal(second.cached, true);
  assert.equal(forced.cached, false);
  assert.equal(first.investmentInsightCount, 8);

  const longEntry = reportEntry({
    id: "long_report",
    companyIntro: Array.from({ length: 60 }, (_value, index) => (
      `## 公司 ${index + 1}\n\n公司 ${index + 1} 完成本周融资并披露业务进展。`
    )).join("\n\n")
  });
  const fallbackService = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({ entry: longEntry, state: { entries: [], sources: [] } })
  });
  const fallback = await fallbackService.prepareEntryPresentation(longEntry.id);

  assert.equal(fallback.ok, true);
  assert.equal(fallback.planningMode, "deterministic-fallback");
  assert.ok(fallback.plan.slides.length <= WEEKLY_FALLBACK_MAXIMUM_SLIDES);
  assert.equal(fallback.plan.profile, VC_PRESENTATION_PROFILE);
});
