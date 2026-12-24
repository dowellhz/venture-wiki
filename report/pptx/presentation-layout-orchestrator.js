"use strict";

const { Result } = require("../../shared/result.js");
const {
  DEFAULT_TEMPLATE_ID,
  resolvePresentationLayout
} = require("./presentation-layout-resolver.js");

function normalizePresentationLayouts(plan = {}, context = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.slides)) {
    return Result.fail("Presentation layout orchestration requires a plan with slides");
  }
  const templateId = String(context.templateId || plan.templateId || DEFAULT_TEMPLATE_ID);
  const warnings = [];
  const recentSkeletons = [];
  let previousLayoutId = "";
  let previousGroupId = "";
  const slides = [];
  for (const [slideIndex, slide] of plan.slides.entries()) {
    const resolved = resolvePresentationLayout(slide, {
      ...context,
      templateId,
      slideIndex,
      recentSkeletons,
      previousLayoutId,
      previousGroupId
    });
    if (!resolved.ok) return resolved;
    warnings.push(...resolved.warnings);
    const layout = resolved.layout;
    slides.push({
      ...slide,
      resolvedLayout: {
        templateId: layout.templateId,
        templateVersion: layout.templateVersion,
        layoutId: layout.id,
        family: layout.family,
        visualSkeleton: layout.visualSkeleton
      }
    });
    recentSkeletons.push(layout.visualSkeleton);
    previousLayoutId = layout.id;
    previousGroupId = slide.visualGroupId;
  }
  return Result.ok({
    plan: {
      ...plan,
      templateId,
      templateVersion: slides[0]?.resolvedLayout?.templateVersion || "",
      presentationWarnings: mergeWarnings(plan.presentationWarnings, warnings),
      slides
    },
    warnings
  });
}

function applyPresentationLayouts(plan = {}, context = {}) {
  const result = normalizePresentationLayouts(plan, context);
  if (!result.ok) throw new Error(result.error);
  return result.plan;
}

function mergeWarnings(existing, added) {
  const values = [...(Array.isArray(existing) ? existing : []), ...added];
  const unique = new Map(values.map((item) => [JSON.stringify(item), item]));
  return Array.from(unique.values());
}

module.exports = {
  applyPresentationLayouts,
  normalizePresentationLayouts
};
