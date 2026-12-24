"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const JSZip = require("jszip");

const {
  createEntryPresentationService,
  entryPresentationCheckpointKey
} = require("../report/pptx/entry-presentation-service.js");
const {
  describeEntryPresentation
} = require("../report/pptx/entry-presentation-revision.js");
const { inspectPptxBuffer } = require("../report/pptx/pptx-render-inspector.js");
const { Result } = require("../shared/result.js");

test("entry presentation service renders editable OOXML slides", async () => {
  const progress = [];
  const service = createEntryPresentationService({
    now: () => new Date("2026-08-01T08:00:00.000Z"),
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "entry_pptx_1",
        title: "可编辑演示公司",
        type: "公司",
        status: "已发布",
        summary: "用于验证原生 PPTX 文本和形状。",
        companyIntro: "可编辑演示公司是一家企业软件公司。",
        sections: { 核心业务: "提供可编辑演示文稿生成服务。" },
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    })
  });

  const result = await service.renderEntryPresentation("entry_pptx_1", {
    reportProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(result.filename, "可编辑演示公司.pptx");
  assert.equal(result.renderer, "pptxgenjs");
  assert.equal(result.buffer.subarray(0, 2).toString("latin1"), "PK");
  assert.ok(result.buffer.includes(Buffer.from("可编辑演示公司")));
  assert.ok(result.buffer.includes(Buffer.from("提供可编辑演示文稿生成服务")));
  assert.equal(result.inspection.slideCount, result.plan.slides.length);
  assert.equal(result.plan.schemaVersion, 3);
  assert.equal(result.qualityReport.ok, true);
  assert.equal(result.qualityReport.phase, "post_render");
  assert.deepEqual(result.presentationWarnings, result.plan.presentationWarnings);
  assert.ok(result.plan.slides.every((slide) => /^slide-[0-9a-f]{16}$/.test(slide.slideId)));
  const pageProgress = progress.filter((event) => event.stage === "rendering_page");
  assert.equal(pageProgress.length, result.plan.slides.length);
  assert.equal(pageProgress.at(-1).slideIndex, result.plan.slides.length);
  assert.equal(pageProgress.at(-1).slideCount, result.plan.slides.length);
  assert.equal(pageProgress.at(-1).slideId, result.plan.slides.at(-1).slideId);
});

test("entry presentation service preserves empty entries and renderer failures as retryable errors", async () => {
  const emptyService = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({ entry: { id: "empty", title: "空条目" }, state: {} })
  });
  const failedService = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({
      entry: { id: "broken", title: "异常条目", summary: "有正文" },
      state: {}
    }),
    renderer: { render: async () => { throw new Error("renderer unavailable"); } }
  });

  const empty = await emptyService.renderEntryPresentation("empty");
  const failed = await failedService.renderEntryPresentation("broken");

  assert.equal(empty.ok, false);
  assert.equal(empty.status, 422);
  assert.match(empty.error, /正文为空/);
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 500);
  assert.match(failed.error, /renderer unavailable/);
});

test("PPTX inspector rejects non-OOXML and incomplete files", () => {
  assert.equal(inspectPptxBuffer(Buffer.from("not a pptx")).ok, false);
  const fakeZip = Buffer.concat([Buffer.from("PK"), Buffer.alloc(20_000)]);
  const result = inspectPptxBuffer(fakeZip);
  assert.equal(result.ok, false);
  assert.match(result.error, /missing OOXML members/);
});

test("entry presentation service renders statistical markdown as editable charts", async () => {
  const service = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "monthly_ai",
        title: "AI 投融资月报",
        type: "速递",
        renderMode: "markdown",
        companyIntro: [
          "# AI 投融资月报",
          "## 行业结构",
          "| 行业 | 事件数 | 占比 |",
          "| --- | --- | --- |",
          "| 应用层 | 60 | 43.8% |",
          "| 基础设施 | 29 | 21.2% |",
          "| Agent | 24 | 17.5% |"
        ].join("\n"),
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    })
  });

  const result = await service.renderEntryPresentation("monthly_ai");

  assert.equal(result.ok, true);
  assert.ok(result.plan.slides.some((slide) => slide.kind === "chart"));
  assert.ok(result.buffer.includes(Buffer.from("ppt/charts/chart1.xml")));
  assert.ok(result.buffer.includes(Buffer.from("ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx")));
});

test("entry presentation service keeps persisted growth charts for sparse monthly reports", async () => {
  const service = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "monthly_growth",
        title: "AI 投融资月报",
        type: "速递",
        status: "已发布",
        renderMode: "markdown",
        companyIntro: "# 投资结论\n\n资本活跃度回升。",
        financingGrowth: {
          period: "monthly",
          charts: [{
            id: "monthly-event-count-growth",
            kind: "line",
            title: "最近 12 个月融资事件数走势",
            takeaway: "融资事件数较上一期增长 20%",
            unit: "起",
            categories: ["25-08", "25-09", "25-10", "25-11", "25-12", "26-01", "26-02", "26-03", "26-04", "26-05", "26-06", "26-07"],
            series: [{ name: "融资事件数", values: [2, 3, 4, 3, 5, 4, 6, 7, 5, 8, 10, 12] }]
          }]
        },
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    })
  });

  const result = await service.renderEntryPresentation("monthly_growth");
  const archive = await JSZip.loadAsync(result.buffer);

  assert.equal(result.ok, true);
  assert.ok(result.plan.slides.some((slide) => slide.kind === "chart"));
  assert.ok(Object.keys(archive.files).some((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name)));
  assert.ok(Object.keys(archive.files).some((name) => /^ppt\/embeddings\/Microsoft_Excel_Worksheet\d+\.xlsx$/.test(name)));
});

test("entry presentation service renders v2 weekly research in judgment-first order", async () => {
  const markdown = [
    "# 本周核心行业判断",
    "推理成本下降正在把竞争重心从模型能力转向工作流分发。",
    "# 行业阶段与关键变量",
    "行业从试验部署进入生产验证阶段。",
    "# 行业机会地图",
    "推理基础设施和可观测性是优先验证方向。",
    "# 反向证据与证伪指标",
    "若生产调用量没有增长，则上述判断被削弱。",
    "# 事件与来源附录",
    "| 地区 | 公司 | 轮次 | 金额 | 产品层 | 投资方 |",
    "|---|---|---|---|---|---|",
    "| 中国 | 星火智能 | A轮 | 1亿元 | Agent 层 | 示例资本 |",
    "| 中国 | 远山算力 | B轮 | 2亿元 | 基础设施层 | 产业基金 |",
    "| 海外 | Global Infra | Seed | 3000万美元 | 基础设施层 | Global Fund |",
    "| 海外 | Workflow AI | Series A | 2000万美元 | 应用层 | Example Ventures |",
    "## 来源索引",
    "- https://example.com/source"
  ].join("\n");
  const service = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "weekly_ai_v2",
        title: "AI 行业投融资周报",
        type: "速递",
        status: "已发布",
        renderMode: "markdown",
        companyIntro: markdown,
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    })
  });

  const result = await service.renderEntryPresentation("weekly_ai_v2");

  assert.equal(result.ok, true);
  assert.equal(result.renderer, "pptxgenjs");
  assert.equal(result.inspection.slideCount, result.plan.slides.length);
  assert.ok(result.buffer.includes(Buffer.from("推理成本下降")));
  const slideTitles = result.plan.slides.map((slide) => `${slide.kind}:${slide.title || ""}`);
  assert.ok(result.plan.slides.findIndex((slide) => slide.title === "本周核心行业判断")
    < result.plan.slides.findIndex((slide) => slide.kind === "metrics"), slideTitles.join(" | "));
  assert.ok(result.plan.slides.findIndex((slide) => slide.title === "行业机会地图")
    < result.plan.slides.findIndex((slide) => slide.kind === "table"));
  assert.equal(result.plan.slides.at(-2).title, "反向证据与证伪指标");
  assert.equal(result.plan.slides.at(-1).kind, "sources");
});

test("entry presentation service retries structured AI output once with a deterministic quality fallback", async () => {
  let renderCount = 0;
  const progress = [];
  const passed = {
    ok: true, status: "passed", issues: [], blockingIssues: [], metrics: { slideCount: 2 }
  };
  const failed = {
    ok: false,
    status: "failed",
    issues: [{ code: "presentation_rendered_numbers_drift", blocking: true }],
    blockingIssues: [{ code: "presentation_rendered_numbers_drift", message: "关键数字发生漂移" }],
    metrics: { slideCount: 2 }
  };
  const service = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "ai_quality_fallback",
        title: "AI 投融资周报",
        type: "速递",
        renderMode: "markdown",
        companyIntro: "# AI 投融资周报\n\n## 关键数据\n\n本周共有 42 起融资事件。",
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    }),
    aiPlanService: {
      createPlan: async ({ basisPlan }) => Result.ok({ plan: basisPlan, model: "mock-model" })
    },
    renderer: {
      render: async () => {
        renderCount += 1;
        return Buffer.from(`render-${renderCount}`);
      }
    },
    inspect: (_buffer, { expectedSlideCount }) => Result.ok({ bytes: 20_000, slideCount: expectedSlideCount }),
    qualityGate: {
      inspectPlan: (plan, { attempt }) => Result.ok({ report: { ...passed, metrics: { slideCount: plan.slides.length, attempt } } }),
      inspectRendered: async (_plan, { attempt }) => Result.ok({ report: attempt === 1 ? failed : passed })
    },
    now: () => new Date("2026-08-03T00:00:00.000Z")
  });

  const result = await service.renderEntryPresentation("ai_quality_fallback", {
    reportProgress: (event) => progress.push(event.stage)
  });

  assert.equal(result.ok, true);
  assert.equal(renderCount, 2);
  assert.equal(result.planningMode, "deterministic-quality-fallback");
  assert.equal(result.qualityRepair.attemptCount, 1);
  assert.deepEqual(result.qualityRepair.reasonCodes, ["presentation_rendered_numbers_drift"]);
  assert.equal(progress.filter((stage) => stage === "remediating").length, 1);
});

test("entry presentation service repairs one geometry-failed page before considering a deck fallback", async () => {
  let renderCount = 0;
  const passed = {
    ok: true, status: "passed", issues: [], blockingIssues: [], metrics: { slideCount: 3 }
  };
  const service = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "ai_page_repair",
        title: "AI 投融资周报",
        type: "速递",
        renderMode: "markdown",
        companyIntro: "# AI 投融资周报\n\n本周市场结构呈现两条清晰主线。",
        contentHash: "page-repair-revision",
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    }),
    buildPlan: () => ({
      title: "AI 投融资周报",
      slides: [
        { kind: "cover", title: "AI 投融资周报", subtitle: "本周市场结构观察" },
        {
          kind: "bullets",
          title: "市场结构呈现两条清晰主线",
          role: "trend",
          bullets: [
            "区域：国内项目保持增长",
            "阶段：早期融资占比提升",
            "赛道：基础设施热度回升"
          ]
        },
        { kind: "sources", title: "来源与口径", sources: [{ title: "公开材料" }] }
      ]
    }),
    aiPlanService: {
      createPlan: async ({ basisPlan }) => Result.ok({ plan: basisPlan, model: "mock-model" })
    },
    renderer: {
      render: async () => {
        renderCount += 1;
        return Buffer.from(`render-${renderCount}`);
      }
    },
    inspect: (_buffer, { expectedSlideCount }) => Result.ok({ bytes: 20_000, slideCount: expectedSlideCount }),
    qualityGate: {
      inspectPlan: () => Result.ok({ report: passed }),
      inspectRendered: async (plan, { attempt }) => {
        if (attempt > 1) return Result.ok({ report: passed });
        const target = plan.slides[1];
        const blockingIssues = [{
          code: "presentation_text_overlap",
          category: "geometry",
          blocking: true,
          repairable: true,
          slideId: target.slideId,
          slideIndex: 2
        }];
        return Result.ok({
          report: { ok: false, status: "failed", issues: blockingIssues, blockingIssues }
        });
      }
    },
    now: () => new Date("2026-08-03T00:00:00.000Z")
  });

  const result = await service.renderEntryPresentation("ai_page_repair");

  assert.equal(result.ok, true);
  assert.equal(renderCount, 2);
  assert.equal(result.planningMode, "structured-ai-page-repair");
  assert.equal(result.qualityRepair.scope, "single-slide-layout");
  assert.equal(result.qualityRepair.slideIndex, 2);
  assert.notEqual(result.qualityRepair.fromLayoutId, result.qualityRepair.toLayoutId);
  assert.deepEqual(result.plan.slides[1].bullets, [
    "区域：国内项目保持增长",
    "阶段：早期融资占比提升",
    "赛道：基础设施热度回升"
  ]);
});

test("entry presentation service restores a persisted plan before repeating AI planning", async () => {
  const entry = {
    id: "ai_checkpoint_resume",
    title: "AI 投融资周报",
    type: "速递",
    renderMode: "markdown",
    companyIntro: "# AI 投融资周报\n\n本周融资结构保持稳定。",
    contentHash: "checkpoint-content-revision",
    sourceIds: []
  };
  const identity = describeEntryPresentation(entry);
  const checkpointPlan = {
    schemaVersion: 3,
    title: entry.title,
    slides: [
      { slideId: "slide-0000000000000001", kind: "cover", title: entry.title },
      {
        slideId: "slide-0000000000000002",
        kind: "bullets",
        title: "恢复的投资判断",
        bullets: ["本周融资结构保持稳定。"]
      }
    ]
  };
  let aiCalls = 0;
  const service = createEntryPresentationService({
    readEntryPresentationBundle: async () => ({ entry, state: { entries: [], sources: [] } }),
    aiPlanService: {
      createPlan: async () => {
        aiCalls += 1;
        return Result.fail("不应重复调用 AI");
      }
    }
  });

  const prepared = await service.prepareEntryPresentation(entry.id, {
    checkpointData: {
      presentationGeneration: {
        version: 1,
        checkpointKey: entryPresentationCheckpointKey(identity),
        plan: checkpointPlan,
        planningMode: "structured-ai",
        modelRevision: "deepseek:test"
      }
    }
  });

  assert.equal(prepared.ok, true);
  assert.equal(prepared.resumed, true);
  assert.equal(prepared.plan, checkpointPlan);
  assert.equal(prepared.planningMode, "structured-ai");
  assert.equal(aiCalls, 0);
});
