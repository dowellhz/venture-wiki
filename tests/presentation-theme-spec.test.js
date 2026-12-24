"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  ENGINEER_NOTEBOOK_STYLE,
  addEngineerGrid
} = require("../report/pptx/presentation-engineer-notebook-style.js");
const {
  ENGINEER_NOTEBOOK_THEME_SPEC
} = require("../report/pptx/presentation-engineer-notebook-theme.js");
const {
  colorContrastRatio,
  createPresentationThemeSpec,
  validatePresentationThemeSpec
} = require("../report/pptx/presentation-theme-spec.js");
const {
  VC_PRESENTATION_THEME
} = require("../report/pptx/presentation-vc-theme.js");

test("Engineer Notebook theme is valid, immutable and shared by compatibility adapters", () => {
  const validation = validatePresentationThemeSpec(ENGINEER_NOTEBOOK_THEME_SPEC);

  assert.equal(validation.ok, true);
  assert.equal(ENGINEER_NOTEBOOK_THEME_SPEC.version, "engineer-notebook-2");
  assert.equal(Object.isFrozen(ENGINEER_NOTEBOOK_THEME_SPEC), true);
  assert.equal(Object.isFrozen(ENGINEER_NOTEBOOK_THEME_SPEC.components.table), true);
  assert.equal(VC_PRESENTATION_THEME.themeSpec, ENGINEER_NOTEBOOK_THEME_SPEC);
  assert.equal(VC_PRESENTATION_THEME.components, ENGINEER_NOTEBOOK_THEME_SPEC.components);
  assert.equal(ENGINEER_NOTEBOOK_STYLE.paper, ENGINEER_NOTEBOOK_THEME_SPEC.components.page.background);
  assert.equal(ENGINEER_NOTEBOOK_STYLE.guideDark, ENGINEER_NOTEBOOK_THEME_SPEC.components.page.guideDark);
});

test("Engineer Notebook grid can be constrained to an illustration content mask", () => {
  const shapes = [];
  addEngineerGrid({
    addShape: (_type, options) => shapes.push(options)
  }, {
    ShapeType: { line: "line" }
  }, {
    width: 13.333,
    height: 7.5
  }, {
    x: 1,
    y: 2,
    w: 2,
    h: 1
  });

  assert.equal(shapes.length, 14);
  assert.deepEqual(shapes[0], {
    x: 1,
    y: 2,
    w: 0,
    h: 1,
    line: { color: ENGINEER_NOTEBOOK_STYLE.grid, transparency: 24, width: 0.25 }
  });
  assert.equal(shapes.at(-1).x, 1);
  assert.equal(shapes.at(-1).y, 3);
  assert.equal(shapes.at(-1).w, 2);
});

test("theme creation clones input and enforces required tokens, colors and contrast", () => {
  const source = structuredClone(ENGINEER_NOTEBOOK_THEME_SPEC);
  const created = createPresentationThemeSpec(source);

  assert.equal(created.ok, true);
  assert.notEqual(created.theme, source);
  source.components.table.headerFill = "FFFFFF";
  assert.equal(created.theme.components.table.headerFill, "0B2E4F");

  const optionalDefaults = structuredClone(ENGINEER_NOTEBOOK_THEME_SPEC);
  delete optionalDefaults.components.page.footerRule;
  delete optionalDefaults.components.metrics.label;
  const defaulted = createPresentationThemeSpec(optionalDefaults);
  assert.equal(defaulted.ok, true);
  assert.equal(defaulted.theme.components.page.footerRule, defaulted.theme.components.page.titleRule);
  assert.equal(defaulted.theme.components.metrics.label, defaulted.theme.components.content.body);

  const missing = structuredClone(ENGINEER_NOTEBOOK_THEME_SPEC);
  delete missing.components.chart.palette;
  assert.equal(createPresentationThemeSpec(missing).ok, false);

  const invalidColor = structuredClone(ENGINEER_NOTEBOOK_THEME_SPEC);
  invalidColor.components.table.border = "blue";
  assert.equal(createPresentationThemeSpec(invalidColor).ok, false);

  const insufficientContrast = structuredClone(ENGINEER_NOTEBOOK_THEME_SPEC);
  insufficientContrast.components.content.body = insufficientContrast.components.content.background;
  const contrastResult = createPresentationThemeSpec(insufficientContrast);
  assert.equal(contrastResult.ok, false);
  assert.match(contrastResult.error, /contrast/);
  assert.ok(colorContrastRatio("FFFFFF", "0B2E4F") > 4.5);

  const invalidFontHierarchy = structuredClone(ENGINEER_NOTEBOOK_THEME_SPEC);
  invalidFontHierarchy.minimumFontSizes.slideTitle = 10;
  assert.equal(createPresentationThemeSpec(invalidFontHierarchy).ok, false);
});

test("VC theme-aware renderers do not declare private hex palettes", () => {
  const files = [
    "entry-presentation-vc-renderer.js",
    "entry-presentation-vc-renderer-support.js",
    "entry-presentation-vc-section-renderer.js",
    "entry-presentation-vc-table-renderer.js",
    "presentation-engineer-notebook-style.js",
    "presentation-vc-theme.js"
  ];
  const violations = files.flatMap((file) => {
    const contents = fs.readFileSync(path.join(__dirname, "..", "report", "pptx", file), "utf8");
    return contents.match(/["']#?[0-9A-F]{6}["']/gi)?.map((color) => `${file}:${color}`) || [];
  });

  assert.deepEqual(violations, []);
});
