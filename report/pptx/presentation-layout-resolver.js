"use strict";

const { Result } = require("../../shared/result.js");
const {
  DEFAULT_PRESENTATION_LAYOUT_REGISTRY
} = require("./presentation-layout-registry.js");
const {
  hasStructuredBulletGroups
} = require("./presentation-bullet-grouping.js");

const DEFAULT_TEMPLATE_ID = "engineer-notebook-vc";

function resolvePresentationLayout(slide = {}, context = {}) {
  const registry = context.registry || DEFAULT_PRESENTATION_LAYOUT_REGISTRY;
  const templateId = String(context.templateId || DEFAULT_TEMPLATE_ID);
  const kind = String(slide.kind || "bullets");
  const requestedFamily = String(slide.layoutIntent?.family || "split");
  const warnings = [];
  const structuredFamily = validateStructuredFamily(slide, requestedFamily, warnings, context.slideIndex);
  let candidates = registry.listCompatible({ templateId, kind, family: structuredFamily });
  if (!candidates.length) {
    candidates = registry.listCompatible({ templateId, kind });
    warnings.push(layoutWarning("layout_family_unavailable_fallback", context.slideIndex, requestedFamily));
  }
  if (!candidates.length) {
    return Result.fail(`Presentation layout unavailable for ${templateId}/${kind}`);
  }
  const compatible = candidates.filter((layout) => layoutFitsCapacity(layout, slide));
  if (!compatible.length) {
    warnings.push(layoutWarning("layout_capacity_exceeded_fallback", context.slideIndex, requestedFamily));
  }
  const fallback = registry.getFallback({ templateId, kind });
  const pool = compatible.length ? compatible : fallback ? [fallback] : candidates;
  const ranked = pool.map((layout) => ({
    layout,
    score: scoreLayout(layout, slide, context)
  })).sort((left, right) => right.score - left.score || left.layout.id.localeCompare(right.layout.id));
  const selected = ranked[0]?.layout || registry.getFallback({ templateId, kind });
  if (!selected) return Result.fail(`Presentation layout fallback unavailable for ${templateId}/${kind}`);
  return Result.ok({ layout: selected, warnings });
}

function validateStructuredFamily(slide, requestedFamily, warnings, slideIndex) {
  if (requestedFamily === "timeline" && !hasStructuredTimeline(slide)) {
    warnings.push(layoutWarning("timeline_requires_structured_data", slideIndex, requestedFamily));
    return "split";
  }
  if (requestedFamily === "matrix" && slide.kind !== "table" && !hasStructuredMatrix(slide)) {
    warnings.push(layoutWarning("matrix_requires_structured_data", slideIndex, requestedFamily));
    return "split";
  }
  return requestedFamily;
}

function scoreLayout(layout, slide, context) {
  const intent = slide.layoutIntent || {};
  const count = presentationLayoutItemCount(slide);
  const bulletRelation = presentationBulletRelation(slide);
  let score = layout.fallback ? 3 : 0;
  if (layout.family === intent.family) score += 40;
  if (!layout.densities.length || layout.densities.includes(intent.density)) score += 8;
  if (!layout.emphases.length || layout.emphases.includes(intent.emphasis)) score += 6;
  if (layout.requiresStructuredData && hasRequiredData(layout.requiresStructuredData, slide)) score += 30;
  if (layout.id === "bullets-focus" && count <= 1) score += 32;
  if (layout.id === "bullets-split" && count >= 2 && count <= 4) {
    score += ["comparison", "labelled"].includes(bulletRelation) ? 72 : 23;
  }
  if (layout.id === "bullets-grouped") score += bulletRelation === "grouped" ? 92 : -80;
  if (layout.id === "bullets-list" && count >= 2) score += bulletRelation === "unordered" ? 32 : 8;
  if (layout.id === "bullets-numbered") score += bulletRelation === "ordered" ? 72 : -80;
  if (layout.id === "chart-with-takeaway" && slide.takeaway) score += 24;
  if (layout.id === "chart-full" && !slide.takeaway) score += 18;
  if (layout.id === "table-ranking" && isRankingTable(slide)) score += 28;
  if (layout.id === "table-comparison" && !isRankingTable(slide)) score += 16;
  if (slide.continuation && context.previousGroupId === slide.visualGroupId
      && context.previousLayoutId === layout.id) score += 80;
  if (!slide.continuation && context.recentSkeletons?.slice(-2).every((value) => value === layout.visualSkeleton)) {
    score -= 90;
  }
  return score;
}

function presentationBulletRelation(slide = {}) {
  const bullets = (slide.bullets || []).map((value) => String(value || "").trim()).filter(Boolean);
  if (!bullets.length) return "unordered";
  if (hasStructuredBulletGroups(slide)) return "grouped";
  const ordinals = bullets.map((value) => value.match(/^(\d+)[.、]\s*/)?.[1] || "");
  const hasCompleteSequence = ordinals.every(Boolean)
    && ordinals.every((value, index) => Number(value) === index + 1);
  const context = `${slide.title || ""} ${slide.sectionTitle || ""}`;
  if (hasCompleteSequence || /排名|步骤|流程|优先级|路线图|Top\s*\d+/i.test(context)) return "ordered";
  if (/对比|比较|差异|中外|国内与海外|中国.*海外/.test(context)) return "comparison";
  if (bullets.length >= 2 && bullets.length <= 4
      && bullets.every((value) => /^[^：:]{1,16}[：:]\s*\S+/.test(value))) return "labelled";
  return "unordered";
}

function layoutFitsCapacity(layout, slide) {
  const count = presentationLayoutItemCount(slide);
  const capacity = layout.capacity || {};
  if (capacity.minimumItems !== undefined && count < capacity.minimumItems) return false;
  if (capacity.maximumItems !== undefined && count > capacity.maximumItems) return false;
  if (capacity.maximumItemCharacters !== undefined
      && presentationLayoutTextItems(slide).some((value) => Array.from(value).length > capacity.maximumItemCharacters)) {
    return false;
  }
  if (capacity.maximumStackedItemCharacters !== undefined) {
    const values = presentationLayoutTextItems(slide);
    const stackedPredecessors = values.slice(0, Math.max(0, values.length - 2));
    if (stackedPredecessors.some((value) => Array.from(value).length > capacity.maximumStackedItemCharacters)) {
      return false;
    }
  }
  if (capacity.maximumRows !== undefined && (slide.rows?.length || 0) > capacity.maximumRows) return false;
  if (capacity.maximumColumns !== undefined && (slide.headers?.length || 0) > capacity.maximumColumns) return false;
  return !layout.requiresStructuredData || hasRequiredData(layout.requiresStructuredData, slide);
}

function presentationLayoutTextItems(slide = {}) {
  if (slide.kind === "bullets") return (slide.bullets || []).map((value) => String(value || ""));
  if (slide.kind === "thesis") return [slide.statement, ...(slide.support || [])].map((value) => String(value || ""));
  if (slide.kind === "sources") return (slide.sources || []).map((source) => String(source?.title || ""));
  return [];
}

function presentationLayoutItemCount(slide = {}) {
  if (slide.kind === "metrics") return slide.metrics?.length || 0;
  if (slide.kind === "table") return slide.rows?.length || 0;
  if (slide.kind === "chart") return slide.series?.[0]?.values?.length || 0;
  if (slide.kind === "deal") return (slide.highlights?.length || 0) + (slide.risks?.length || 0);
  if (slide.kind === "thesis") return slide.support?.length || 0;
  if (slide.kind === "sources") return slide.sources?.length || 0;
  if (hasStructuredTimeline(slide)) return slide.timeline.length;
  if (hasStructuredMatrix(slide)) return slide.matrix.items.length;
  return slide.bullets?.length || 0;
}

function hasRequiredData(requirement, slide) {
  if (requirement === "timeline") return hasStructuredTimeline(slide);
  if (requirement === "matrix") return hasStructuredMatrix(slide);
  if (requirement === "bullet-groups") return hasStructuredBulletGroups(slide);
  return true;
}

function hasStructuredTimeline(slide = {}) {
  return Array.isArray(slide.timeline) && slide.timeline.length >= 2
    && slide.timeline.every((item) => String(item?.label || "").trim() && String(item?.date || "").trim());
}

function hasStructuredMatrix(slide = {}) {
  const matrix = slide.matrix;
  return Boolean(matrix && String(matrix.xLabel || "").trim() && String(matrix.yLabel || "").trim()
    && Array.isArray(matrix.items) && matrix.items.length >= 2
    && matrix.items.every((item) => String(item?.label || "").trim()
      && Number.isFinite(Number(item?.x)) && Number.isFinite(Number(item?.y))));
}

function isRankingTable(slide = {}) {
  return (slide.headers || []).some((header) => /排名|序号|编号/.test(String(header || "")));
}

function layoutWarning(code, slideIndex, family) {
  return { code, slideIndex: Number(slideIndex) + 1, family };
}

module.exports = {
  DEFAULT_TEMPLATE_ID,
  hasStructuredMatrix,
  hasStructuredTimeline,
  layoutFitsCapacity,
  presentationLayoutItemCount,
  presentationBulletRelation,
  resolvePresentationLayout
};
