"use strict";

const { Result } = require("../../shared/result.js");

const REQUIRED_THEME_PATHS = Object.freeze([
  "id",
  "version",
  "layout",
  "canvas.width",
  "canvas.height",
  "fonts.heading",
  "fonts.body",
  "minimumFontSizes.deckTitle",
  "minimumFontSizes.slideTitle",
  "minimumFontSizes.body",
  "components.page.background",
  "components.page.grid",
  "components.page.gridDark",
  "components.page.guide",
  "components.page.guideDark",
  "components.page.titleRule",
  "components.cover.background",
  "components.cover.kicker",
  "components.cover.title",
  "components.cover.edition",
  "components.cover.subtitle",
  "components.cover.accent",
  "components.cover.metadata",
  "components.content.background",
  "components.content.kicker",
  "components.content.title",
  "components.content.body",
  "components.content.muted",
  "components.content.divider",
  "components.content.footer",
  "components.section.background",
  "components.section.number",
  "components.section.kicker",
  "components.section.title",
  "components.section.statement",
  "components.section.defaultAccent",
  "components.table.accent",
  "components.table.headerFill",
  "components.table.headerText",
  "components.table.primaryRowFill",
  "components.table.alternateRowFill",
  "components.table.border",
  "components.table.bodyText",
  "components.chart.gridLine",
  "components.chart.dataLabel",
  "components.chart.palette",
  "components.chart.takeawayFill",
  "components.chart.takeawayTitle",
  "components.chart.takeawayText",
  "components.metrics.label",
  "components.metrics.detail",
  "components.deal.company",
  "components.deal.thesis",
  "components.deal.divider",
  "components.deal.positive",
  "components.deal.warning",
  "components.sources.heading",
  "components.sources.code",
  "components.sources.title",
  "components.sources.detail",
  "components.callout.text",
  "components.callout.fill",
  "components.risk.positive",
  "components.risk.warning",
  "components.risk.negative"
]);

const REQUIRED_CONTRAST_PAIRS = Object.freeze([
  ["components.cover.title", "components.cover.background", 4.5],
  ["components.cover.subtitle", "components.cover.background", 4.5],
  ["components.content.title", "components.content.background", 4.5],
  ["components.content.body", "components.content.background", 4.5],
  ["components.section.title", "components.section.background", 4.5],
  ["components.section.statement", "components.section.background", 4.5],
  ["components.table.headerText", "components.table.headerFill", 4.5],
  ["components.table.bodyText", "components.table.primaryRowFill", 4.5],
  ["components.table.bodyText", "components.table.alternateRowFill", 4.5],
  ["components.callout.text", "components.callout.fill", 4.5]
]);

function createPresentationThemeSpec(input = {}) {
  const candidate = cloneValue(input);
  applyOptionalThemeDefaults(candidate);
  const validation = validatePresentationThemeSpec(candidate);
  if (!validation.ok) return validation;
  return Result.ok({ theme: deepFreeze(candidate) });
}

function validatePresentationThemeSpec(theme = {}) {
  const missing = REQUIRED_THEME_PATHS.filter((path) => isMissing(readPath(theme, path)));
  if (missing.length) {
    return Result.fail(`Presentation theme missing required tokens: ${missing.join(", ")}`, { missing });
  }
  if (!isPositiveNumber(theme.canvas.width) || !isPositiveNumber(theme.canvas.height)) {
    return Result.fail("Presentation theme canvas dimensions must be positive numbers");
  }
  if (!isPositiveNumber(theme.minimumFontSizes.deckTitle)
      || !isPositiveNumber(theme.minimumFontSizes.slideTitle)
      || !isPositiveNumber(theme.minimumFontSizes.body)) {
    return Result.fail("Presentation theme minimum font sizes must be positive numbers");
  }
  if (Number(theme.minimumFontSizes.body) < 12
      || Number(theme.minimumFontSizes.slideTitle) < Number(theme.minimumFontSizes.body)
      || Number(theme.minimumFontSizes.deckTitle) < Number(theme.minimumFontSizes.slideTitle)) {
    return Result.fail("Presentation theme minimum font sizes must preserve body, slide and deck hierarchy");
  }
  const invalidColors = collectColorTokens(theme.components)
    .filter(({ value }) => !isColor(value))
    .map(({ path }) => path);
  if (invalidColors.length) {
    return Result.fail(`Presentation theme contains invalid colors: ${invalidColors.join(", ")}`, {
      invalidColors
    });
  }
  const contrastFailures = REQUIRED_CONTRAST_PAIRS.flatMap(([foregroundPath, backgroundPath, minimum]) => {
    const ratio = colorContrastRatio(readPath(theme, foregroundPath), readPath(theme, backgroundPath));
    return ratio >= minimum ? [] : [{ foregroundPath, backgroundPath, minimum, ratio }];
  });
  if (contrastFailures.length) {
    return Result.fail("Presentation theme contains insufficient text contrast", { contrastFailures });
  }
  return Result.ok({ theme });
}

function applyOptionalThemeDefaults(theme) {
  const components = theme?.components;
  if (!components) return theme;
  assignMissing(components.page, "footerRule", components.page?.titleRule);
  assignMissing(components.content, "muted", components.content?.body);
  assignMissing(components.content, "divider", components.page?.titleRule);
  assignMissing(components.content, "footer", components.content?.muted);
  assignMissing(components.section, "defaultAccent", components.content?.kicker);
  assignMissing(components.chart, "takeawayFill", components.callout?.fill);
  assignMissing(components.chart, "takeawayTitle", components.callout?.text);
  assignMissing(components.chart, "takeawayText", components.content?.body);
  assignMissing(components.metrics, "label", components.content?.body);
  assignMissing(components.metrics, "detail", components.content?.muted);
  assignMissing(components.deal, "company", components.content?.title);
  assignMissing(components.deal, "thesis", components.content?.body);
  assignMissing(components.deal, "divider", components.content?.divider);
  assignMissing(components.deal, "positive", components.risk?.positive);
  assignMissing(components.deal, "warning", components.risk?.warning);
  assignMissing(components.sources, "heading", components.content?.title);
  assignMissing(components.sources, "code", components.content?.kicker);
  assignMissing(components.sources, "title", components.content?.body);
  assignMissing(components.sources, "detail", components.content?.muted);
  return theme;
}

function assignMissing(target, key, fallback) {
  if (target && isMissing(target[key]) && !isMissing(fallback)) target[key] = fallback;
}

function collectColorTokens(value, path = "components") {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => collectColorTokens(item, `${path}.${index}`));
  }
  if (!value || typeof value !== "object") return [{ path, value }];
  return Object.entries(value).flatMap(([key, item]) => collectColorTokens(item, `${path}.${key}`));
}

function isColor(value) {
  return typeof value === "string" && /^[0-9A-F]{6}$/i.test(value);
}

function colorContrastRatio(foreground, background) {
  if (!isColor(foreground) || !isColor(background)) return 0;
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
}

function relativeLuminance(color) {
  const channels = [0, 2, 4].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255);
  const [red, green, blue] = channels.map((channel) => (
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  ));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function readPath(value, path) {
  return String(path || "").split(".").reduce((current, key) => current?.[key], value);
}

function isMissing(value) {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
}

function isPositiveNumber(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0;
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)]));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

module.exports = {
  REQUIRED_CONTRAST_PAIRS,
  REQUIRED_THEME_PATHS,
  applyOptionalThemeDefaults,
  colorContrastRatio,
  createPresentationThemeSpec,
  validatePresentationThemeSpec
};
