"use strict";

const {
  ENGINEER_NOTEBOOK_THEME_SPEC
} = require("./presentation-engineer-notebook-theme.js");

const page = ENGINEER_NOTEBOOK_THEME_SPEC.components.page;
const ENGINEER_NOTEBOOK_STYLE = Object.freeze({
  name: ENGINEER_NOTEBOOK_THEME_SPEC.id,
  version: ENGINEER_NOTEBOOK_THEME_SPEC.version,
  paper: page.background,
  grid: page.grid,
  gridDark: page.gridDark,
  guide: page.guide,
  guideDark: page.guideDark,
  titleRule: page.titleRule
});

function buildEngineerGridObjects(theme, { dark = false } = {}) {
  const objects = [];
  const color = dark ? ENGINEER_NOTEBOOK_STYLE.gridDark : ENGINEER_NOTEBOOK_STYLE.grid;
  const transparency = dark ? 42 : 24;
  const step = 0.25;
  for (let x = 0; x <= theme.width; x += step) {
    objects.push({
      line: {
        x,
        y: 0,
        w: 0,
        h: theme.height,
        line: { color, transparency, width: 0.25 }
      }
    });
  }
  for (let y = 0; y <= theme.height; y += step) {
    objects.push({
      line: {
        x: 0,
        y,
        w: theme.width,
        h: 0,
        line: { color, transparency, width: 0.25 }
      }
    });
  }
  return objects;
}

function addEngineerGrid(slide, presentation, theme, options = {}) {
  const dark = Boolean(options.dark);
  const color = dark ? ENGINEER_NOTEBOOK_STYLE.gridDark : ENGINEER_NOTEBOOK_STYLE.grid;
  const transparency = dark ? 42 : 24;
  const step = 0.25;
  const left = finiteOr(options.x, 0);
  const top = finiteOr(options.y, 0);
  const width = finiteOr(options.w, theme.width);
  const height = finiteOr(options.h, theme.height);
  for (let x = left; x <= left + width; x += step) {
    slide.addShape(presentation.ShapeType.line, {
      x,
      y: top,
      w: 0,
      h: height,
      line: { color, transparency, width: 0.25 }
    });
  }
  for (let y = top; y <= top + height; y += step) {
    slide.addShape(presentation.ShapeType.line, {
      x: left,
      y,
      w: width,
      h: 0,
      line: { color, transparency, width: 0.25 }
    });
  }
}

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function addEngineerGuide(slide, presentation, theme, options = {}) {
  const color = options.dark ? ENGINEER_NOTEBOOK_STYLE.guideDark : ENGINEER_NOTEBOOK_STYLE.guide;
  slide.addShape(presentation.ShapeType.line, {
    x: 0.43,
    y: 0,
    w: 0,
    h: theme.height,
    line: { color, transparency: options.dark ? 32 : 12, width: 0.8 }
  });
}

function isHealthcarePresentationTitle(value = "") {
  return /医疗|医药|健康|临床|生物|制药/.test(String(value || ""));
}

module.exports = {
  ENGINEER_NOTEBOOK_STYLE,
  addEngineerGrid,
  addEngineerGuide,
  buildEngineerGridObjects,
  isHealthcarePresentationTitle
};
