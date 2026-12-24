"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  finalizePresentationPlan
} = require("../report/pptx/presentation-plan-finalizer.js");
const {
  createPresentationSlideRemediationService
} = require("../report/pptx/presentation-slide-remediation-service.js");

test("presentation slide remediation changes only one registered layout and preserves facts", () => {
  const plan = samplePlan();
  const target = plan.slides[1];
  const originalLayout = target.resolvedLayout.layoutId;
  const originalContent = withoutResolvedLayout(target);
  const service = createPresentationSlideRemediationService({
    now: () => new Date("2026-08-03T08:00:00.000Z")
  });

  const result = service.repair({
    plan,
    report: failedReport([geometryIssue(target, 2)])
  });

  assert.equal(result.ok, true);
  assert.equal(result.repair.scope, "single-slide-layout");
  assert.equal(result.repair.slideId, target.slideId);
  assert.equal(result.repair.fromLayoutId, originalLayout);
  assert.notEqual(result.repair.toLayoutId, originalLayout);
  assert.deepEqual(withoutResolvedLayout(result.plan.slides[1]), originalContent);
  assert.deepEqual(result.plan.slides.map((slide) => slide.slideId), plan.slides.map((slide) => slide.slideId));
  assert.equal(result.plan.slides[0], plan.slides[0]);
  assert.equal(result.plan.slides[2], plan.slides[2]);
});

test("presentation slide remediation rejects multi-page and fact-level failures", () => {
  const plan = samplePlan();
  const service = createPresentationSlideRemediationService();
  const first = plan.slides[0];
  const second = plan.slides[1];

  const multiple = service.repair({
    plan,
    report: failedReport([geometryIssue(first, 1), geometryIssue(second, 2)])
  });
  const factDrift = service.repair({
    plan,
    report: failedReport([{
      code: "presentation_rendered_numbers_drift",
      category: "numbers",
      blocking: true,
      repairable: true,
      slideId: second.slideId,
      slideIndex: 2
    }])
  });

  assert.equal(multiple.ok, false);
  assert.match(multiple.error, /多个页面/);
  assert.equal(factDrift.ok, false);
  assert.match(factDrift.error, /不适合单页版式修复/);
});

test("presentation slide remediation does not turn unordered facts into numbered steps", () => {
  const plan = samplePlan();
  plan.slides[1].bullets = ["国内项目保持增长", "早期融资占比提升", "基础设施热度回升"];
  plan.slides[1].resolvedLayout = {
    ...plan.slides[1].resolvedLayout,
    layoutId: "bullets-list",
    visualSkeleton: "bullets-list"
  };
  const service = createPresentationSlideRemediationService();

  const result = service.repair({
    plan,
    report: failedReport([geometryIssue(plan.slides[1], 2)])
  });

  assert.equal(result.ok, true);
  assert.notEqual(result.repair.toLayoutId, "bullets-numbered");
});

function samplePlan() {
  return finalizePresentationPlan({
    title: "单页修复测试",
    slides: [
      { kind: "cover", title: "单页修复测试", subtitle: "保持事实内容不变" },
      {
        kind: "bullets",
        title: "市场结构呈现两条清晰主线",
        role: "trend",
        bullets: [
          "区域：国内项目保持增长",
          "阶段：早期融资占比提升",
          "赛道：基础设施热度回升"
        ],
        evidenceSnippets: ["国内项目保持增长，早期融资占比提升，基础设施热度回升。"]
      },
      {
        kind: "sources",
        title: "来源与口径",
        sources: [{ title: "测试来源", url: "https://example.com/source" }]
      }
    ]
  }, {
    entry: { id: "slide_repair", contentHash: "revision-1" }
  });
}

function failedReport(blockingIssues) {
  return { ok: false, status: "failed", issues: blockingIssues, blockingIssues };
}

function geometryIssue(slide, slideIndex) {
  return {
    code: "presentation_text_overlap",
    category: "geometry",
    blocking: true,
    repairable: true,
    slideId: slide.slideId,
    slideIndex
  };
}

function withoutResolvedLayout(slide) {
  const { resolvedLayout: _resolvedLayout, ...content } = slide;
  return content;
}
