"use strict";

const { VC_PRESENTATION_THEME } = require("./presentation-vc-theme.js");
const {
  addEngineerGrid,
  addEngineerGuide
} = require("./presentation-engineer-notebook-style.js");

function renderVcSectionSlide(presentation, slidePlan, assets = {}) {
  const { colors, fonts } = VC_PRESENTATION_THEME;
  const section = VC_PRESENTATION_THEME.components.section;
  const accent = resolveAccent(slidePlan.colorRole, colors);
  const illustrated = Boolean(assets.sectionImagePath);
  const slide = presentation.addSlide();
  slide.background = { color: section.background };
  if (illustrated) {
    slide.addImage({
      path: assets.sectionImagePath,
      x: 0,
      y: 0,
      w: VC_PRESENTATION_THEME.width,
      h: VC_PRESENTATION_THEME.height
    });
  } else {
    addEngineerGrid(slide, presentation, VC_PRESENTATION_THEME, { dark: true });
    addEngineerGuide(slide, presentation, VC_PRESENTATION_THEME, { dark: true });
  }
  slide.addText(slidePlan.number || "", {
    x: 0.92,
    y: illustrated ? 1.42 : 1.8,
    w: 4.7,
    h: 1.2,
    fontFace: fonts.heading,
    fontSize: 52,
    bold: false,
    color: section.number,
    margin: 0
  });
  slide.addText(slidePlan.kicker || "SECTION", {
    x: 0.98,
    y: 0.92,
    w: 3.8,
    h: 0.25,
    fontFace: fonts.heading,
    fontSize: 11,
    bold: true,
    color: section.kicker,
    charSpacing: 1.5,
    margin: 0
  });
  slide.addShape(presentation.ShapeType.line, {
    x: illustrated ? 0.98 : 6.76,
    y: illustrated ? 4.18 : 3.03,
    w: illustrated ? 4.35 : 4.55,
    h: 0,
    line: { color: accent, width: 2.2 }
  });
  slide.addText(slidePlan.title || "章节", {
    x: illustrated ? 0.98 : 6.85,
    y: illustrated ? 2.9 : 2.05,
    w: illustrated ? 4.8 : 5.3,
    h: 1.25,
    fontFace: fonts.heading,
    fontSize: 29,
    bold: false,
    color: section.title,
    margin: 0,
    fit: "shrink",
    valign: "middle"
  });
  slide.addText(slidePlan.statement || "", {
    x: illustrated ? 1.0 : 6.86,
    y: illustrated ? 4.58 : 3.5,
    w: illustrated ? 4.75 : 5.0,
    h: 1.18,
    fontFace: fonts.body,
    fontSize: 17,
    color: section.statement,
    margin: 0,
    fit: "shrink"
  });
  return slide;
}

function resolveAccent(role, colors) {
  if (role === "orange" || role === "china") return colors.orange;
  if (role === "green" || role === "positive") return colors.green;
  if (role === "red" || role === "risk") return colors.red;
  return colors.blue;
}

module.exports = {
  renderVcSectionSlide
};
