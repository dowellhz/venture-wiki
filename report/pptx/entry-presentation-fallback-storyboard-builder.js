"use strict";

const {
  MAX_PRESENTATION_SLIDES,
  VC_PRESENTATION_PROFILE
} = require("./entry-presentation-ai-plan-schema.js");
const {
  VC_PRESENTATION_DESIGN_PLAYBOOK,
  VC_PRESENTATION_DESIGN_VERSION
} = require("./presentation-vc-design-playbook.js");
const {
  finalizePresentationPlan
} = require("./presentation-plan-finalizer.js");
const {
  composeVcStorySlides,
  hasPresentationGrowth,
  hasRichDataset
} = require("./entry-presentation-vc-storyboard-builder.js");
const {
  consolidatePresentationRiskSlides
} = require("./presentation-narrative-balance-service.js");

function composeFallbackStoryboard({
  cover,
  contentSlides = [],
  sourceSlides = [],
  dataset = {},
  maximumSlides = 30
} = {}) {
  const industryResearch = dataset?.research?.mode === "industry_research"
    && Array.isArray(dataset.events)
    && dataset.events.length > 0;
  if (!industryResearch && !hasRichDataset(dataset) && !hasPresentationGrowth(dataset)) {
    const classified = contentSlides.map((slide) => (
      slide.kind === "bullets" && !slide.role
        ? { ...slide, role: fallbackNarrativeRole(slide) }
        : slide
    ));
    const balanced = consolidatePresentationRiskSlides(classified, {
      maximumRiskSlides: VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumRiskSlides,
      maximumBullets: VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumBullets
    });
    return [cover, ...balanced, ...sourceSlides].filter(Boolean).slice(0, maximumSlides);
  }
  return composeVcStorySlides({
    cover,
    aiSlides: selectFallbackNarrativeSlides(contentSlides),
    sourceSlides,
    dataset,
    maximum: maximumSlides
  });
}

function selectFallbackNarrativeSlides(slides = []) {
  return slides
    .filter((slide) => slide.kind === "bullets")
    .map((slide) => ({ ...slide, role: fallbackNarrativeRole(slide) }))
    .filter((slide) => slide.role);
}

function fallbackNarrativeRole(slide = {}) {
  const title = String(slide.baseTitle || slide.title || "");
  if (/风险|待核验|反证|反向证据|证伪|局限|未披露/.test(title)) return "risk";
  if (/投资启示|投资含义|机会地图|价值链|利润池|商业化|重点公司|未来|观察/.test(title)) return "implication";
  if (/行业阶段|关键变量|趋势|赛道|技术|产品|需求|战略群组|监管|支付|资本流向|结构变化/.test(title)) return "trend";
  if (/核心行业判断|核心资本信号|摘要|概览|总体|市场/.test(title)) return "market";
  return "";
}

function normalizeMaximumSlides(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return MAX_PRESENTATION_SLIDES;
  return Math.max(4, Math.min(MAX_PRESENTATION_SLIDES, Math.floor(parsed)));
}

function finalizeFallbackPresentationPlan(basisPlan = {}, slides = []) {
  return finalizePresentationPlan({
    ...basisPlan,
    schemaVersion: 3,
    profile: VC_PRESENTATION_PROFILE,
    designPlaybookVersion: VC_PRESENTATION_DESIGN_VERSION,
    planningMode: "deterministic-fallback",
    presentationWarnings: [],
    slides: slides.map(resetFallbackPlanningMetadata)
  });
}

function resetFallbackPlanningMetadata(slide = {}) {
  const { resolvedLayout: _resolvedLayout, slideId: _slideId, ...content } = slide;
  return content;
}

module.exports = {
  composeFallbackStoryboard,
  fallbackNarrativeRole,
  finalizeFallbackPresentationPlan,
  normalizeMaximumSlides
};
