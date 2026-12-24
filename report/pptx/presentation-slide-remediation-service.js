"use strict";

const { Result } = require("../../shared/result.js");
const {
  DEFAULT_PRESENTATION_LAYOUT_REGISTRY
} = require("./presentation-layout-registry.js");
const {
  layoutFitsCapacity,
  presentationBulletRelation
} = require("./presentation-layout-resolver.js");

const REPAIRABLE_CATEGORIES = new Set(["density", "geometry", "layout"]);

function createPresentationSlideRemediationService({
  registry = DEFAULT_PRESENTATION_LAYOUT_REGISTRY,
  now = () => new Date()
} = {}) {
  function repair({ plan = {}, report = {} } = {}) {
    if (!Array.isArray(plan.slides)) {
      return Result.fail("PPT 单页修复需要有效页面规划");
    }
    const target = resolveRepairTarget(plan, report);
    if (!target.ok) return target;
    const slide = plan.slides[target.slideIndex - 1];
    const templateId = String(slide.resolvedLayout?.templateId || plan.templateId || "");
    const currentLayoutId = String(slide.resolvedLayout?.layoutId || "");
    const alternative = chooseAlternativeLayout({
      registry,
      templateId,
      slide,
      currentLayoutId
    });
    if (!alternative) {
      return Result.fail("失败页没有容量足够的替代版式", {
        slideId: target.slideId,
        slideIndex: target.slideIndex
      });
    }
    const repairedSlide = {
      ...slide,
      resolvedLayout: resolvedLayoutMetadata(alternative)
    };
    const slides = plan.slides.map((item, index) => (
      index === target.slideIndex - 1 ? repairedSlide : item
    ));
    const repairedPlan = { ...plan, slides };
    const invariant = verifyRepairInvariant(plan, repairedPlan, target.slideIndex);
    if (!invariant.ok) return invariant;
    return Result.ok({
      plan: repairedPlan,
      repair: {
        attempted: true,
        attemptCount: 1,
        scope: "single-slide-layout",
        slideId: target.slideId,
        slideIndex: target.slideIndex,
        fromLayoutId: currentLayoutId,
        toLayoutId: alternative.id,
        reasonCodes: target.issues.map((issue) => issue.code),
        repairedAt: normalizeGeneratedAt(now()),
        message: `PPT 第 ${target.slideIndex} 页已切换安全版式：${currentLayoutId} → ${alternative.id}`
      }
    });
  }

  return { repair };
}

function resolveRepairTarget(plan, report) {
  const blockingIssues = Array.isArray(report.blockingIssues) ? report.blockingIssues : [];
  if (!blockingIssues.length) return Result.fail("PPT 质量报告没有阻断问题");
  if (blockingIssues.some((issue) => (
    issue.repairable === false || !REPAIRABLE_CATEGORIES.has(String(issue.category || ""))
  ))) {
    return Result.fail("PPT 阻断问题不适合单页版式修复");
  }
  const targets = new Map();
  for (const issue of blockingIssues) {
    const slideIndex = resolveSlideIndex(plan, issue);
    if (!slideIndex) return Result.fail("PPT 阻断问题无法定位到具体页面");
    const slideId = String(plan.slides[slideIndex - 1]?.slideId || "");
    if (!targets.has(slideId)) targets.set(slideId, { slideId, slideIndex, issues: [] });
    targets.get(slideId).issues.push(issue);
  }
  if (targets.size !== 1) return Result.fail("PPT 阻断问题涉及多个页面，不能执行单页修复");
  return Result.ok({ ...targets.values().next().value });
}

function resolveSlideIndex(plan, issue) {
  const requestedIndex = Number(issue.slideIndex);
  if (Number.isInteger(requestedIndex) && requestedIndex >= 1 && requestedIndex <= plan.slides.length) {
    const slide = plan.slides[requestedIndex - 1];
    if (!issue.slideId || issue.slideId === slide.slideId) return requestedIndex;
  }
  const slideId = String(issue.slideId || "");
  const index = slideId ? plan.slides.findIndex((slide) => slide.slideId === slideId) : -1;
  return index >= 0 ? index + 1 : 0;
}

function chooseAlternativeLayout({ registry, templateId, slide, currentLayoutId }) {
  return registry.listCompatible({ templateId, kind: slide.kind })
    .filter((layout) => layout.id !== currentLayoutId && layoutFitsCapacity(layout, slide))
    .map((layout) => ({ layout, score: safetyScore(layout, slide) }))
    .sort((left, right) => right.score - left.score || left.layout.id.localeCompare(right.layout.id))[0]?.layout || null;
}

function safetyScore(layout, slide) {
  const capacity = layout.capacity || {};
  let score = layout.fallback ? 100 : 0;
  if (layout.visualSkeleton !== slide.resolvedLayout?.visualSkeleton) score += 40;
  if (layout.densities?.includes("dense")) score += 20;
  score += Math.min(20, Number(capacity.maximumItems || capacity.maximumRows || 0));
  score += Math.min(20, Number(capacity.maximumItemCharacters || 0) / 12);
  if (slide.kind === "bullets") {
    const relation = presentationBulletRelation(slide);
    if (layout.id === "bullets-numbered" && relation !== "ordered") score -= 100;
    if (layout.id === "bullets-split" && !["comparison", "labelled"].includes(relation)) score -= 20;
  }
  return score;
}

function resolvedLayoutMetadata(layout) {
  return {
    templateId: layout.templateId,
    templateVersion: layout.templateVersion,
    layoutId: layout.id,
    family: layout.family,
    visualSkeleton: layout.visualSkeleton
  };
}

function verifyRepairInvariant(before, after, targetSlideIndex) {
  if (before.slides.length !== after.slides.length) {
    return Result.fail("PPT 单页修复不能改变页数");
  }
  for (const [index, slide] of before.slides.entries()) {
    const repaired = after.slides[index];
    if (slide.slideId !== repaired.slideId) {
      return Result.fail("PPT 单页修复不能改变稳定 slideId");
    }
    if (index !== targetSlideIndex - 1 && repaired !== slide) {
      return Result.fail("PPT 单页修复不能修改其他页面");
    }
    if (index === targetSlideIndex - 1
        && stableStringify(withoutResolvedLayout(slide)) !== stableStringify(withoutResolvedLayout(repaired))) {
      return Result.fail("PPT 单页修复不能改写页面事实内容");
    }
  }
  return Result.ok();
}

function withoutResolvedLayout(slide = {}) {
  const { resolvedLayout: _resolvedLayout, ...content } = slide;
  return content;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

function normalizeGeneratedAt(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "") : date.toISOString();
}

module.exports = {
  REPAIRABLE_CATEGORIES,
  chooseAlternativeLayout,
  createPresentationSlideRemediationService,
  verifyRepairInvariant
};
