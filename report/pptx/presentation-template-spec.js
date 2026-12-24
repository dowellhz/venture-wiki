"use strict";

const { Result } = require("../../shared/result.js");
const {
  ALLOWED_LAYOUT_DENSITIES,
  ALLOWED_LAYOUT_EMPHASES,
  ALLOWED_LAYOUT_FAMILIES,
  COMPATIBLE_FAMILIES_BY_KIND
} = require("./presentation-slide-plan-metadata.js");

const ALLOWED_PRESENTATION_KINDS = Object.freeze(Object.keys(COMPATIBLE_FAMILIES_BY_KIND));
const ALLOWED_STRUCTURED_DATA_REQUIREMENTS = Object.freeze(["timeline", "matrix", "bullet-groups"]);

function createPresentationTemplateSpec(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Result.fail("Presentation template spec must be an object");
  }
  const id = normalizeId(input.id);
  const version = normalizeText(input.version);
  const themeId = normalizeId(input.themeId);
  if (!id || !version || !themeId) {
    return Result.fail("Presentation template spec requires id, version and themeId");
  }
  if (!Array.isArray(input.layouts) || !input.layouts.length) {
    return Result.fail("Presentation template spec requires at least one layout");
  }
  const layouts = [];
  const layoutIds = new Set();
  for (const rawLayout of input.layouts) {
    const normalized = normalizeTemplateLayout(rawLayout, { templateId: id, templateVersion: version });
    if (!normalized.ok) return normalized;
    if (layoutIds.has(normalized.layout.id)) {
      return Result.fail(`Presentation template contains duplicate layout: ${normalized.layout.id}`);
    }
    layoutIds.add(normalized.layout.id);
    layouts.push(normalized.layout);
  }
  const missingKinds = ALLOWED_PRESENTATION_KINDS.filter((kind) => (
    !layouts.some((layout) => layout.kinds.includes(kind) && layout.fallback)
  ));
  if (missingKinds.length) {
    return Result.fail(`Presentation template missing fallback layouts: ${missingKinds.join(", ")}`, {
      missingKinds
    });
  }
  return Result.ok({
    template: deepFreeze({
      id,
      version,
      themeId,
      description: normalizeText(input.description),
      inspiration: normalizeText(input.inspiration),
      layouts
    })
  });
}

function normalizeTemplateLayout(input = {}, context = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Result.fail("Presentation template layout must be an object");
  }
  const id = normalizeId(input.id);
  const family = normalizeText(input.family);
  const kinds = uniqueAllowed(input.kinds, ALLOWED_PRESENTATION_KINDS);
  const densities = uniqueAllowed(input.densities, ALLOWED_LAYOUT_DENSITIES);
  const emphases = uniqueAllowed(input.emphases, ALLOWED_LAYOUT_EMPHASES);
  const visualSkeleton = normalizeId(input.visualSkeleton);
  if (!id || !visualSkeleton || !ALLOWED_LAYOUT_FAMILIES.includes(family) || !kinds.length) {
    return Result.fail("Presentation template layout has invalid id, family, kinds or visualSkeleton");
  }
  const incompatibleKinds = kinds.filter((kind) => (
    !(COMPATIBLE_FAMILIES_BY_KIND[kind] || []).includes(family)
  ));
  if (incompatibleKinds.length) {
    return Result.fail(`Presentation template layout family incompatible with: ${incompatibleKinds.join(", ")}`);
  }
  const requiresStructuredData = normalizeText(input.requiresStructuredData);
  if (requiresStructuredData && !ALLOWED_STRUCTURED_DATA_REQUIREMENTS.includes(requiresStructuredData)) {
    return Result.fail(`Presentation template layout has unsupported data requirement: ${requiresStructuredData}`);
  }
  const capacity = normalizeCapacity(input.capacity);
  if (!capacity.ok) return capacity;
  return Result.ok({
    layout: {
      id,
      templateId: context.templateId,
      templateVersion: context.templateVersion,
      family,
      kinds,
      densities,
      emphases,
      visualSkeleton,
      fallback: Boolean(input.fallback),
      requiresStructuredData,
      capacity: capacity.value
    }
  });
}

function normalizeCapacity(input = {}) {
  const capacity = {};
  for (const key of [
    "minimumItems",
    "maximumItems",
    "maximumItemCharacters",
    "maximumStackedItemCharacters",
    "maximumRows",
    "maximumColumns"
  ]) {
    if (input?.[key] === undefined) continue;
    const value = Number(input[key]);
    if (!Number.isInteger(value) || value < 0) {
      return Result.fail(`Presentation template capacity ${key} must be a non-negative integer`);
    }
    capacity[key] = value;
  }
  if (capacity.minimumItems !== undefined && capacity.maximumItems !== undefined
      && capacity.minimumItems > capacity.maximumItems) {
    return Result.fail("Presentation template minimumItems cannot exceed maximumItems");
  }
  return Result.ok({ value: capacity });
}

function uniqueAllowed(values, allowed) {
  if (!Array.isArray(values)) return [];
  return Array.from(new Set(values.map(normalizeText).filter((value) => allowed.includes(value))));
}

function normalizeId(value) {
  const id = normalizeText(value);
  return /^[a-z0-9][a-z0-9-]{1,63}$/.test(id) ? id : "";
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

module.exports = {
  ALLOWED_PRESENTATION_KINDS,
  ALLOWED_STRUCTURED_DATA_REQUIREMENTS,
  createPresentationTemplateSpec,
  normalizeTemplateLayout
};
