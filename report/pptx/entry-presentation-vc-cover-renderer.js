"use strict";

const {
  VC_PRESENTATION_THEME
} = require("./presentation-vc-theme.js");
const {
  formatVcDate,
  vcCoverTitleSize
} = require("./entry-presentation-vc-renderer-support.js");
const {
  addEngineerGrid,
  addEngineerGuide,
  isHealthcarePresentationTitle
} = require("./presentation-engineer-notebook-style.js");
const {
  coverDisplayTitle
} = require("./presentation-cover-title-policy.js");

function renderVcCover(presentation, slidePlan, assets = {}) {
  const { fonts, height, minimumFontSizes, width } = VC_PRESENTATION_THEME;
  const cover = VC_PRESENTATION_THEME.components.cover;
  const slide = presentation.addSlide();
  const healthcare = isHealthcarePresentationTitle(slidePlan.title);
  const coverImagePath = healthcare ? assets.healthcareCoverImagePath : assets.genericVcCoverImagePath;
  const illustrated = Boolean(coverImagePath);
  const displayTitle = coverDisplayTitle(slidePlan.title);
  slide.background = { color: cover.background };
  if (coverImagePath) {
    slide.addImage({ path: coverImagePath, x: 0, y: 0, w: width, h: height });
  } else {
    addEngineerGrid(slide, presentation, VC_PRESENTATION_THEME);
    addEngineerGuide(slide, presentation, VC_PRESENTATION_THEME);
  }
  slide.addText(`ENTERPRISE WIKI · RESEARCH NOTE · ${resolveCoverCadence(slidePlan.title)}`, {
    x: 0.88, y: 0.78, w: 5.5, h: 0.28,
    fontFace: fonts.heading, fontSize: 11, bold: true, color: cover.kicker,
    charSpacing: 1.5, margin: 0
  });
  slide.addText(displayTitle, {
    x: 0.88, y: 1.72, w: illustrated ? 6.15 : 11.2, h: 0.9,
    fontFace: fonts.heading,
    fontSize: illustrated ? minimumFontSizes.deckTitle : Math.max(minimumFontSizes.deckTitle, vcCoverTitleSize(displayTitle)),
    bold: false, color: cover.title, margin: 0, fit: "shrink", valign: "middle"
  });
  slide.addText("Engineer Notebook 版", {
    x: 0.9, y: 2.88, w: 3.8, h: 0.36,
    fontFace: fonts.heading, fontSize: 20, color: cover.edition, margin: 0
  });
  if (slidePlan.subtitle) {
    slide.addText(slidePlan.subtitle, {
      x: 0.9, y: 4.1, w: illustrated ? 5.0 : 10.8, h: 1.0,
      fontFace: fonts.body, fontSize: 14, color: cover.subtitle, margin: 0,
      fit: "shrink", breakLine: false, valign: "top", lineSpacingMultiple: 1.1
    });
  }
  slide.addShape(presentation.ShapeType.line, {
    x: 0.9, y: 3.72, w: 4.45, h: 0,
    line: { color: cover.accent, width: 1.6 }
  });
  slide.addText(resolveCoverDate(slidePlan), {
    x: 0.9, y: height - 0.72, w: 2.4, h: 0.22,
    fontFace: fonts.body, fontSize: 12, color: cover.metadata, margin: 0
  });
  slide.addText("基于 Enterprise Wiki 已发布报告生成", {
    x: 0.9, y: height - 0.46, w: 4.2, h: 0.18,
    fontFace: fonts.body, fontSize: 12, color: cover.metadata, align: "left", margin: 0
  });
  return slide;
}

function resolveCoverDate(slidePlan = {}) {
  const title = String(slidePlan.title || "");
  const range = title.match(/(\d{4}-\d{2}-\d{2})\s*(?:至|—|–|-)\s*(\d{4}-\d{2}-\d{2})/);
  return range ? `${range[1]} — ${range[2]}` : formatVcDate(slidePlan.generatedAt);
}

function resolveCoverCadence(value = "") {
  const title = String(value || "");
  if (title.includes("月报") || title.includes("月度")) return "MONTHLY";
  if (title.includes("周报") || title.includes("周度")) return "WEEKLY";
  return "REPORT";
}

module.exports = {
  coverDisplayTitle,
  renderVcCover,
  resolveCoverCadence,
  resolveCoverDate
};
