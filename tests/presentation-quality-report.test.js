"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { Result } = require("../shared/result.js");
const {
  createEntryPresentationService
} = require("../report/pptx/entry-presentation-service.js");
const {
  createPresentationQualityReport
} = require("../report/pptx/presentation-quality-report.js");
const {
  createPresentationQualityGateService
} = require("../report/pptx/presentation-quality-gate-service.js");

test("presentation quality report accepts a finalized deterministic plan and records metrics", async () => {
  const plan = await validPlan();

  const result = createPresentationQualityReport({ plan, renderer: "pptxgenjs", attempt: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.report.ok, true);
  assert.equal(result.report.metrics.slideCount, plan.slides.length);
  assert.equal(result.report.metrics.planningBatchCount, plan.planningBatches.length);
  assert.equal(result.report.metrics.renderer, "pptxgenjs");
  assert.equal(result.report.metrics.generationDurationMs, null);
  assert.equal(result.report.metrics.inspectedBytes, null);
  assert.equal(Object.values(result.report.metrics.layoutDistribution).reduce((sum, count) => sum + count, 0), plan.slides.length);
});

test("presentation quality report blocks duplicate slide identities but keeps title length as a warning", async () => {
  const plan = await validPlan();
  plan.slides[1].slideId = plan.slides[0].slideId;
  plan.slides[1].title = "这是一个明显超过页面单行标题预算并且需要后续压缩处理的特别长的演示文稿页面标题";

  const result = createPresentationQualityReport({ plan });

  assert.equal(result.report.ok, false);
  assert.ok(result.report.blockingIssues.some((issue) => issue.code === "presentation_slide_id_duplicate"));
  const titleIssue = result.report.issues.find((issue) => issue.code === "presentation_slide_title_long");
  assert.equal(titleIssue.blocking, false);
  assert.equal(titleIssue.severity, "medium");
});

test("presentation quality gate classifies rendered numeric drift as blocking", async () => {
  const plan = await validPlan();
  let groundingContext = null;
  const gate = createPresentationQualityGateService({
    inspectGrounding: async (_buffer, _plan, context) => {
      groundingContext = context;
      return Result.fail("关键数字 42 未出现在渲染结果中");
    },
    inspectGeometry: async () => Result.ok({ slides: [], issues: [], metrics: {} }),
    now: () => 125
  });

  const result = await gate.inspectRendered(plan, {
    buffer: Buffer.from("pptx"),
    inspection: Result.ok({ bytes: 4, slideCount: plan.slides.length }),
    renderer: "pptxgenjs",
    startedAt: 100
  });

  assert.equal(result.ok, true);
  assert.equal(result.report.ok, false);
  assert.deepEqual(groundingContext, { renderer: "pptxgenjs" });
  assert.ok(result.report.blockingIssues.some((issue) => issue.code === "presentation_rendered_numbers_drift"));
  assert.equal(result.report.metrics.generationDurationMs, 25);
});

test("presentation quality report projects element findings into page reports", async () => {
  const plan = await validPlan();
  const target = plan.slides[1];
  const result = createPresentationQualityReport({
    plan,
    phase: "post_render",
    geometry: Result.ok({
      issues: [{
        code: "presentation_element_out_of_bounds",
        category: "geometry",
        severity: "high",
        blocking: true,
        repairable: true,
        message: "元素越界",
        slideIndex: 2,
        slideId: target.slideId,
        elementId: "7",
        elementName: "Body",
        box: { x: 1, y: 2, width: 3, height: 4 }
      }],
      slides: [{ slideIndex: 2, metrics: { elementCount: 7 } }],
      metrics: { outOfBoundsCount: 1 }
    })
  });

  assert.equal(result.report.version, 2);
  assert.equal(result.report.ok, false);
  assert.equal(result.report.pageReports[0].status, "passed");
  assert.equal(result.report.pageReports[1].status, "failed");
  const geometryIssue = result.report.pageReports[1].issues.find((issue) => (
    issue.code === "presentation_element_out_of_bounds"
  ));
  assert.equal(geometryIssue.elementId, "7");
  assert.equal(result.report.pageReports[1].metrics.elementCount, 7);
  assert.equal(result.report.metrics.geometry.outOfBoundsCount, 1);
});

test("presentation quality report blocks a tampered VC style manifest", async () => {
  const plan = await validPlan();
  plan.profile = "vc-light";
  plan.styleManifest = { version: 1, fingerprint: "tampered" };

  const result = createPresentationQualityReport({ plan });

  assert.equal(result.report.ok, false);
  assert.ok(result.report.blockingIssues.some((issue) => issue.code === "presentation_style_manifest_invalid"));
});

test("presentation quality report keeps sparse narrative content observable without blocking export", async () => {
  const plan = await validPlan();
  const target = plan.slides.find((slide) => slide.kind === "bullets");
  target.bullets = ["样本少"];
  target.takeaway = "";

  const result = createPresentationQualityReport({ plan });
  const sparseIssue = result.report.issues.find((issue) => (
    issue.code === "presentation_slide_content_sparse" && issue.slideId === target.slideId
  ));

  assert.equal(result.report.ok, true);
  assert.equal(sparseIssue.blocking, false);
  assert.equal(sparseIssue.detail.contentCharacters, 3);
  assert.ok(result.report.metrics.sparseSlideCount >= 1);
});

async function validPlan() {
  const service = createEntryPresentationService({
    now: () => new Date("2026-08-03T00:00:00.000Z"),
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "quality_plan",
        title: "质量报告样例",
        type: "公司",
        summary: "用于验证 PPT 质量报告。",
        sections: { 核心业务: "企业知识生产与演示文稿生成。" },
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    })
  });
  const prepared = await service.prepareEntryPresentation("quality_plan");
  assert.equal(prepared.ok, true);
  return structuredClone(prepared.plan);
}
