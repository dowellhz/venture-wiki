"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../../shared/result.js");
const {
  canonicalPresentationNumericToken,
  extractPresentationNumericTokens
} = require("./presentation-grounding-tokens.js");
const {
  presentationTitleVisualUnits
} = require("./presentation-title-policy.js");

const VISIBLE_FIELDS_BY_KIND = Object.freeze({
  cover: ["title", "subtitle", "tags", "generatedAt"],
  section: ["number", "kicker", "title", "statement"],
  thesis: ["kicker", "title", "statement", "support", "takeaway"],
  metrics: ["kicker", "title", "metrics", "takeaway"],
  chart: ["kicker", "title", "chartType", "series", "takeaway"],
  table: ["kicker", "title", "headers", "rows", "takeaway"],
  deal: ["kicker", "title", "company", "round", "amount", "thesis", "highlights", "risks"],
  bullets: ["kicker", "title", "bullets", "takeaway"],
  sources: ["kicker", "title", "sources", "note"]
});

function createPresentationPlanBaseline(plan = {}, metadata = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.slides)) {
    return Result.fail("Presentation baseline requires a plan with slides");
  }
  const visibleSlides = plan.slides.map(projectVisibleSlide);
  const kindCounts = countSlideKinds(visibleSlides);
  const visibleTextBySlide = visibleSlides.map(collectVisibleText);
  const explicitCompanies = collectExplicitCompanies(visibleSlides);
  const numericTokens = uniqueSorted(visibleTextBySlide.flatMap(extractPresentationNumericTokens)
    .map(canonicalPresentationNumericToken));
  const sourceSlides = visibleSlides.filter((slide) => slide.kind === "sources");
  const planningMetadata = buildPlanningMetadata(plan.slides);
  const baseline = {
    schemaVersion: 3,
    title: normalizeText(plan.title),
    profile: normalizeText(plan.profile),
    planningMode: normalizeText(plan.planningMode),
    designVersion: normalizeText(plan.designPlaybookVersion),
    slideCount: visibleSlides.length,
    kindCounts,
    slideKinds: visibleSlides.map((slide) => slide.kind),
    slideTitles: visibleSlides.map((slide) => normalizeText(slide.title)),
    numericTokens,
    explicitCompanies,
    sourceSlideCount: sourceSlides.length,
    sourceCount: sourceSlides.reduce((total, slide) => total + (slide.sources?.length || 0), 0),
    density: buildDensityBaseline(visibleSlides, visibleTextBySlide),
    planningMetadata,
    generation: {
      durationMs: finiteOrNull(metadata.generationDurationMs),
      fallbackReason: normalizeText(metadata.fallbackReason)
    },
    visibleContentHash: hashCanonical(visibleSlides)
  };
  return Result.ok({ baseline: deepFreeze(baseline) });
}

function comparePresentationPlanBaselines(before = {}, after = {}) {
  const changedKinds = uniqueSorted([
    ...Object.keys(before.kindCounts || {}),
    ...Object.keys(after.kindCounts || {})
  ]).filter((kind) => before.kindCounts?.[kind] !== after.kindCounts?.[kind]);
  return {
    visibleContentUnchanged: before.visibleContentHash === after.visibleContentHash,
    slideCountUnchanged: before.slideCount === after.slideCount,
    sourcesUnchanged: before.sourceCount === after.sourceCount
      && before.sourceSlideCount === after.sourceSlideCount,
    numericTokensUnchanged: sameArray(before.numericTokens, after.numericTokens),
    explicitCompaniesUnchanged: sameArray(before.explicitCompanies, after.explicitCompanies),
    planningMetadataUnchanged: before.planningMetadata?.hash === after.planningMetadata?.hash,
    changedKinds,
    designVersionChanged: before.designVersion !== after.designVersion
  };
}

function buildPlanningMetadata(slides) {
  const metadata = slides.map((slide) => ({
    slideId: normalizeText(slide.slideId),
    visualGroupId: normalizeText(slide.visualGroupId),
    continuation: Boolean(slide.continuation),
    layoutIntent: normalizeVisibleValue(slide.layoutIntent || {}),
    resolvedLayout: normalizeVisibleValue(slide.resolvedLayout || {})
  }));
  const visualSkeletons = metadata.map((item) => normalizeText(item.resolvedLayout.visualSkeleton));
  return {
    slideIds: metadata.map((item) => item.slideId),
    layoutFamilies: metadata.map((item) => normalizeText(item.layoutIntent.family)),
    resolvedLayoutIds: metadata.map((item) => normalizeText(item.resolvedLayout.layoutId)),
    visualSkeletons,
    visualGroupIds: metadata.map((item) => item.visualGroupId),
    continuationCount: metadata.filter((item) => item.continuation).length,
    maximumConsecutiveVisualSkeleton: maximumConsecutive(visualSkeletons.filter(Boolean)),
    hash: hashCanonical(metadata)
  };
}

function projectVisibleSlide(slide = {}) {
  const kind = normalizeText(slide.kind) || "bullets";
  const fields = VISIBLE_FIELDS_BY_KIND[kind] || VISIBLE_FIELDS_BY_KIND.bullets;
  const projected = { kind };
  for (const field of fields) {
    if (slide[field] === undefined) continue;
    projected[field] = normalizeVisibleValue(slide[field]);
  }
  return projected;
}

function normalizeVisibleValue(value) {
  if (typeof value === "string") return normalizeText(value);
  if (Array.isArray(value)) return value.map(normalizeVisibleValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .map(([key, item]) => [key, normalizeVisibleValue(item)]));
}

function countSlideKinds(slides) {
  const counts = {};
  for (const slide of slides) counts[slide.kind] = (counts[slide.kind] || 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}

function collectExplicitCompanies(slides) {
  const companies = [];
  for (const slide of slides) {
    if (slide.kind === "deal" && slide.company) companies.push(slide.company);
    if (slide.kind !== "table") continue;
    const companyColumn = (slide.headers || []).findIndex((header) => /公司|企业|项目/.test(String(header)));
    if (companyColumn < 0) continue;
    for (const row of slide.rows || []) {
      if (row?.[companyColumn]) companies.push(row[companyColumn]);
    }
  }
  return uniqueSorted(companies.map(normalizeText).filter(Boolean));
}

function buildDensityBaseline(slides, textBySlide) {
  const contentCharacterCounts = textBySlide.map((text, index) => (
    ["cover", "section", "sources"].includes(slides[index].kind) ? 0 : Array.from(text).length
  ));
  const sparseSlideIndexes = contentCharacterCounts.flatMap((count, index) => (
    count > 0 && count < 24 ? [index + 1] : []
  ));
  return {
    contentCharacterCounts,
    sparseSlideIndexes,
    longTitleSlideIndexes: slides.flatMap((slide, index) => (
      slide.kind !== "cover" && presentationTitleVisualUnits(slide.title) > 48 ? [index + 1] : []
    )),
    maximumConsecutiveKind: maximumConsecutive(slides.map((slide) => slide.kind))
  };
}

function maximumConsecutive(values) {
  let maximum = 0;
  let current = 0;
  let previous;
  for (const value of values) {
    current = value === previous ? current + 1 : 1;
    maximum = Math.max(maximum, current);
    previous = value;
  }
  return maximum;
}

function collectVisibleText(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(collectVisibleText).join(" ");
  if (!value || typeof value !== "object") return "";
  return Object.values(value).map(collectVisibleText).join(" ");
}

function hashCanonical(value) {
  return createHash("sha256").update(JSON.stringify(sortCanonical(value))).digest("hex");
}

function sortCanonical(value) {
  if (Array.isArray(value)) return value.map(sortCanonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => [key, sortCanonical(item)]));
}

function uniqueSorted(values) {
  return Array.from(new Set(values)).sort((left, right) => String(left).localeCompare(String(right), "zh-CN"));
}

function sameArray(left = [], right = []) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function finiteOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

module.exports = {
  VISIBLE_FIELDS_BY_KIND,
  comparePresentationPlanBaselines,
  createPresentationPlanBaseline,
  projectVisibleSlide
};
