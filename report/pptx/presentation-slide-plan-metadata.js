"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../../shared/result.js");
const {
  mergePresentationBulletContinuations
} = require("./presentation-bullet-grouping.js");

const PRESENTATION_PLAN_SCHEMA_VERSION = 3;
const ALLOWED_LAYOUT_FAMILIES = Object.freeze([
  "split",
  "table-dominant",
  "metric-strip",
  "timeline",
  "matrix",
  "deal-focus"
]);
const ALLOWED_LAYOUT_DENSITIES = Object.freeze(["sparse", "normal", "dense"]);
const ALLOWED_LAYOUT_EMPHASES = Object.freeze(["title", "data", "comparison", "conclusion"]);
const ALLOWED_VISUAL_GROUPS = Object.freeze([
  "opening",
  "market-signal",
  "market-structure",
  "deal-flow",
  "investment-view",
  "risk-review",
  "sources",
  "content"
]);
const ALLOWED_LAYOUT_KEYS = new Set(["family", "density", "emphasis", "groupId", "continuation"]);

const COMPATIBLE_FAMILIES_BY_KIND = Object.freeze({
  cover: ["split"],
  section: ["split"],
  thesis: ["split", "timeline", "matrix"],
  metrics: ["metric-strip", "split"],
  chart: ["split"],
  table: ["table-dominant", "matrix"],
  deal: ["deal-focus", "split"],
  bullets: ["split", "timeline", "matrix"],
  sources: ["split", "table-dominant"]
});

function normalizePresentationPlanMetadata(plan = {}, context = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.slides)) {
    return Result.fail("Presentation metadata requires a plan with slides");
  }
  const entryRevision = resolvePresentationEntryRevision(context.entry || {}, plan.entryRevision);
  const warnings = [];
  const scopeOrdinals = new Map();
  const slideIds = new Set();
  const requestedSlideIds = new Set();
  const slides = plan.slides.map((slide, index) => {
    if (slide.slideId) {
      if (!/^slide-[0-9a-f]{16}$/.test(String(slide.slideId))) {
        warnings.push(warning("invalid_slide_id_rebuilt", index, ["slideId"]));
      } else if (requestedSlideIds.has(slide.slideId)) {
        warnings.push(warning("duplicate_slide_id_rebuilt", index, ["slideId"]));
      }
      requestedSlideIds.add(slide.slideId);
    }
    const normalized = normalizePresentationSlideMetadata(slide, { index, warnings });
    const scope = [normalized.visualGroupId, normalized.kind, normalizeRole(normalized.role)].join(":");
    const ordinal = (scopeOrdinals.get(scope) || 0) + 1;
    scopeOrdinals.set(scope, ordinal);
    let slideId = buildPresentationSlideId({ entryRevision, scope, ordinal });
    if (slideIds.has(slideId)) {
      slideId = buildPresentationSlideId({ entryRevision, scope, ordinal, salt: index + 1 });
      warnings.push(warning("duplicate_slide_id_rebuilt", index, ["slideId"]));
    }
    if (plan.schemaVersion >= PRESENTATION_PLAN_SCHEMA_VERSION
        && slide.slideId && slide.slideId !== slideId) {
      warnings.push(warning("unstable_slide_id_rebuilt", index, ["slideId"]));
    }
    slideIds.add(slideId);
    return { ...normalized, slideId };
  });
  return Result.ok({
    plan: {
      ...plan,
      schemaVersion: PRESENTATION_PLAN_SCHEMA_VERSION,
      entryRevision,
      presentationWarnings: mergeWarnings(plan.presentationWarnings, warnings),
      slides
    },
    warnings
  });
}

function applyPresentationPlanMetadata(plan = {}, context = {}) {
  const result = normalizePresentationPlanMetadata(plan, context);
  if (!result.ok) throw new Error(result.error);
  return result.plan;
}

function normalizePresentationSlideMetadata(slide = {}, context = {}) {
  const index = Number(context.index) || 0;
  const warnings = context.warnings || [];
  const kind = normalizeKind(slide.kind);
  const normalizedSlide = kind === "bullets"
    ? { ...slide, bullets: mergePresentationBulletContinuations(slide.bullets) }
    : slide;
  const rawLayout = isPlainObject(normalizedSlide.layoutIntent) ? normalizedSlide.layoutIntent : {};
  if (slide.layoutIntent !== undefined && !isPlainObject(slide.layoutIntent)) {
    warnings.push(warning("invalid_layout_intent_downgraded", index, ["layoutIntent"]));
  }
  const unknownKeys = Object.keys(rawLayout).filter((key) => !ALLOWED_LAYOUT_KEYS.has(key));
  if (unknownKeys.length) warnings.push(warning("unknown_layout_fields_removed", index, unknownKeys));
  const inferredGroup = inferVisualGroup(normalizedSlide, kind);
  const requestedGroup = rawLayout.groupId || normalizedSlide.visualGroupId;
  const visualGroupId = normalizeEnum(requestedGroup, ALLOWED_VISUAL_GROUPS, inferredGroup, {
    warnings,
    index,
    field: "groupId"
  });
  const defaults = defaultLayoutIntent(normalizedSlide, kind, visualGroupId);
  const family = normalizeCompatibleFamily(rawLayout.family, kind, defaults.family, warnings, index);
  const density = normalizeEnum(rawLayout.density, ALLOWED_LAYOUT_DENSITIES, defaults.density, {
    warnings,
    index,
    field: "density"
  });
  const emphasis = normalizeEnum(rawLayout.emphasis, ALLOWED_LAYOUT_EMPHASES, defaults.emphasis, {
    warnings,
    index,
    field: "emphasis"
  });
  const continuation = normalizeContinuation(
    rawLayout.continuation,
    normalizedSlide.continuation,
    normalizedSlide.title
  );
  return {
    ...normalizedSlide,
    kind,
    visualGroupId,
    continuation,
    layoutIntent: { family, density, emphasis, groupId: visualGroupId, continuation }
  };
}

function resolvePresentationEntryRevision(entry = {}, fallback = "") {
  return normalizeRevision(
    entry.contentHash
      || entry.currentVersionId
      || entry.updatedAt
      || entry.version
      || entry.ingestedAt
      || fallback
      || entry.id
      || "unversioned"
  );
}

function buildPresentationSlideId({ entryRevision, scope, ordinal, salt = "" }) {
  const identity = [entryRevision, scope, ordinal, salt].map(String).join("\u0000");
  return `slide-${createHash("sha256").update(identity).digest("hex").slice(0, 16)}`;
}

function defaultLayoutIntent(slide, kind, visualGroupId) {
  const itemCount = presentationItemCount(slide, kind);
  return {
    family: {
      metrics: "metric-strip",
      table: "table-dominant",
      deal: "deal-focus"
    }[kind] || "split",
    density: ["cover", "section"].includes(kind)
      ? "sparse"
      : itemCount >= 5 ? "dense" : itemCount <= 1 ? "sparse" : "normal",
    emphasis: {
      cover: "title",
      section: "title",
      metrics: "data",
      chart: "data",
      table: "comparison",
      deal: "conclusion",
      thesis: "conclusion"
    }[kind] || (visualGroupId === "risk-review" ? "conclusion" : "comparison")
  };
}

function inferVisualGroup(slide, kind) {
  if (kind === "cover") return "opening";
  if (kind === "sources") return "sources";
  const sectionId = String(slide.id || "").trim();
  if (ALLOWED_VISUAL_GROUPS.includes(sectionId)) return sectionId;
  const role = normalizeRole(slide.role);
  if (role === "risk") return "risk-review";
  if (role === "implication") return "investment-view";
  if (role === "deal" || ["table", "deal"].includes(kind)) return "deal-flow";
  if (["market", "trend"].includes(role) || ["metrics", "chart"].includes(kind)) return "market-signal";
  const context = `${slide.sectionTitle || ""} ${slide.kicker || ""} ${slide.title || ""}`;
  if (/风险|待核验|反证/.test(context)) return "risk-review";
  if (/投资启示|未来|观察|判断/.test(context)) return "investment-view";
  if (/交易|融资|公司|机构/.test(context)) return "deal-flow";
  if (/市场|赛道|轮次|金额|结构/.test(context)) return "market-structure";
  return "content";
}

function presentationItemCount(slide, kind) {
  if (kind === "metrics") return slide.metrics?.length || 0;
  if (kind === "table") return slide.rows?.length || 0;
  if (kind === "chart") return slide.series?.[0]?.values?.length || 0;
  if (kind === "deal") return (slide.highlights?.length || 0) + (slide.risks?.length || 0);
  if (kind === "thesis") return slide.support?.length || 0;
  if (kind === "sources") return slide.sources?.length || 0;
  return slide.bullets?.length || 0;
}

function normalizeCompatibleFamily(value, kind, fallback, warnings, index) {
  if (!value) return fallback;
  if (!ALLOWED_LAYOUT_FAMILIES.includes(value)
      || !(COMPATIBLE_FAMILIES_BY_KIND[kind] || ["split"]).includes(value)) {
    warnings.push(warning("unsupported_layout_family_downgraded", index, ["family"]));
    return fallback;
  }
  return value;
}

function normalizeEnum(value, allowed, fallback, { warnings, index, field }) {
  if (!value) return fallback;
  if (allowed.includes(value)) return value;
  warnings.push(warning("invalid_layout_value_downgraded", index, [field]));
  return fallback;
}

function normalizeContinuation(layoutValue, slideValue, title) {
  if (typeof layoutValue === "boolean") return layoutValue;
  if (typeof slideValue === "boolean") return slideValue;
  return /（续[^）]*）|\(cont(?:inued)?\.?\)/i.test(String(title || ""));
}

function normalizeKind(value) {
  const kind = String(value || "bullets").trim();
  return COMPATIBLE_FAMILIES_BY_KIND[kind] ? kind : "bullets";
}

function normalizeRole(value) {
  const role = String(value || "").trim();
  return ["market", "trend", "deal", "implication", "risk"].includes(role) ? role : "";
}

function normalizeRevision(value) {
  return String(value || "unversioned").replace(/\s+/g, " ").trim().slice(0, 160) || "unversioned";
}

function warning(code, slideIndex, fields) {
  return { code, slideIndex: slideIndex + 1, fields: Array.from(new Set(fields)).sort() };
}

function mergeWarnings(existing, added) {
  const values = [...(Array.isArray(existing) ? existing : []), ...added];
  const unique = new Map(values.map((item) => [JSON.stringify(item), item]));
  return Array.from(unique.values());
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

module.exports = {
  ALLOWED_LAYOUT_DENSITIES,
  ALLOWED_LAYOUT_EMPHASES,
  ALLOWED_LAYOUT_FAMILIES,
  ALLOWED_VISUAL_GROUPS,
  COMPATIBLE_FAMILIES_BY_KIND,
  PRESENTATION_PLAN_SCHEMA_VERSION,
  applyPresentationPlanMetadata,
  buildPresentationSlideId,
  normalizePresentationPlanMetadata,
  normalizePresentationSlideMetadata,
  resolvePresentationEntryRevision
};
