"use strict";

const { VC_PRESENTATION_THEME } = require("./presentation-vc-theme.js");
const {
  addEngineerGrid,
  addEngineerGuide
} = require("./presentation-engineer-notebook-style.js");
const {
  MAX_CONTENT_TITLE_VISUAL_UNITS,
  presentationTitleVisualUnits
} = require("./presentation-title-policy.js");

function addVcContentSlide(presentation, slidePlan, plan, options = {}) {
  const slide = presentation.addSlide("EW_VC_CONTENT");
  const { fonts, components } = VC_PRESENTATION_THEME;
  const content = components.content;
  const titleWidth = options.titleWidth || 11.65;
  const titleLayout = vcContentTitleLayout(slidePlan.title, { width: titleWidth });
  if (options.backgroundImagePath) {
    slide.addImage({
      path: options.backgroundImagePath,
      x: options.backgroundImageX || 0,
      y: options.backgroundImageY || 0,
      w: options.backgroundImageWidth || VC_PRESENTATION_THEME.width,
      h: options.backgroundImageHeight || VC_PRESENTATION_THEME.height
    });
    if (options.backgroundContentMaskWidth) {
      slide.addShape(presentation.ShapeType.rect, {
        x: 0,
        y: 0,
        w: options.backgroundContentMaskWidth,
        h: VC_PRESENTATION_THEME.height,
        line: { color: components.content.background, transparency: 100 },
        fill: { color: components.content.background }
      });
      addEngineerGrid(slide, presentation, VC_PRESENTATION_THEME, {
        w: options.backgroundContentMaskWidth
      });
      addEngineerGuide(slide, presentation, VC_PRESENTATION_THEME);
    }
  }
  slide.addText(slidePlan.kicker || plan.entryType || "VC VIEW", {
    x: 0.78,
    y: 0.38,
    w: 3.0,
    h: 0.2,
    fontFace: fonts.heading,
    fontSize: 9,
    bold: true,
    color: content.kicker,
    charSpacing: 1.2,
    margin: 0
  });
  slide.addText(slidePlan.title || "内容", {
    x: 0.78,
    y: titleLayout.titleY,
    w: titleWidth,
    h: titleLayout.height,
    fontFace: fonts.heading,
    fontSize: titleLayout.fontSize,
    bold: true,
    color: content.title,
    margin: 0,
    fit: "shrink"
  });
  slide.addShape(presentation.ShapeType.line, {
    x: 0.78,
    y: titleLayout.lineY,
    w: 11.78,
    h: 0,
    line: { color: VC_PRESENTATION_THEME.components.content.titleRule, width: 0.8 }
  });
  return { slide, contentY: titleLayout.contentY };
}

function vcContentTitleLayout(value = "", options = {}) {
  const width = Math.max(1, Number(options.width) || 11.65);
  const singleLineBudget = Math.max(12, Math.floor(MAX_CONTENT_TITLE_VISUAL_UNITS * width / 11.65));
  if (presentationTitleVisualUnits(value) > singleLineBudget) {
    return { fontSize: 35, titleY: 0.88, height: 1.3, lineY: 2.25, contentY: 2.45 };
  }
  return { fontSize: 35, titleY: 0.82, height: 0.68, lineY: 1.55, contentY: 1.82 };
}

function renderVcSimpleBullets(slide, presentation, bullets, options = {}) {
  const { fonts, components } = VC_PRESENTATION_THEME;
  const accent = options.color || components.content.kicker;
  const values = bullets.slice(0, 6);
  const layout = vcSimpleBulletLayout(values.length, options.h, options.fontSize);
  values.forEach((bullet, index) => {
    const y = options.y + index * (layout.itemHeight + layout.gap);
    slide.addShape(presentation.ShapeType.ellipse, {
      x: 0.84,
      y: y + layout.markerOffset,
      w: layout.markerSize,
      h: layout.markerSize,
      line: { color: accent, transparency: 100 },
      fill: { color: accent }
    });
    slide.addText(stripVcBulletOrdinal(bullet), {
      x: 1.12,
      y,
      w: options.textWidth || 11.0,
      h: layout.itemHeight,
      fontFace: fonts.body,
      fontSize: layout.fontSize,
      color: components.content.body,
      margin: 0,
      fit: "shrink",
      valign: "top",
      breakLine: false
    });
  });
}

function vcSimpleBulletLayout(count, availableHeight = 4.5, requestedFontSize = 18) {
  const safeCount = Math.max(1, Number(count) || 0);
  const fontSize = Number(requestedFontSize) || 18;
  const gap = 0.14;
  const maximumItemHeight = safeCount === 1 ? 2.2 : safeCount === 2 ? 1.8 : safeCount === 3 ? 1.25 : 0.9;
  const itemHeight = Math.min(
    maximumItemHeight,
    (availableHeight - gap * Math.max(0, safeCount - 1)) / safeCount
  );
  const markerSize = 0.11;
  const firstLineHeight = fontSize * 1.1 / 72;
  return {
    fontSize,
    gap,
    itemHeight,
    markerSize,
    markerOffset: Math.max(0.04, (firstLineHeight - markerSize) / 2)
  };
}

function stripVcBulletOrdinal(value = "") {
  return String(value || "").replace(/^\s*\d+[.、]\s*/, "").trim();
}

function renderVcLabelledList(slide, label, items, x, y, color) {
  const { fonts, components } = VC_PRESENTATION_THEME;
  slide.addText(label, {
    x,
    y,
    w: 2.5,
    h: 0.3,
    fontFace: fonts.heading,
    fontSize: 16,
    bold: true,
    color,
    margin: 0
  });
  (items || []).slice(0, 3).forEach((item, index) => {
    const itemY = y + 0.48 + index * 0.68;
    slide.addText("•", {
      x,
      y: itemY,
      w: 0.16,
      h: 0.3,
      fontFace: fonts.body,
      fontSize: 17,
      color: components.content.body,
      margin: 0
    });
    slide.addText(String(item || "").trim(), {
      x: x + 0.22,
      y: itemY,
      w: 5.13,
      h: 0.58,
      fontFace: fonts.body,
      fontSize: 17,
      color: components.content.body,
      margin: 0,
      fit: "shrink"
    });
  });
}

function renderVcNumberedInsights(slide, presentation, bullets, options = {}) {
  const { fonts, components } = VC_PRESENTATION_THEME;
  const values = (bullets || []).slice(0, 5);
  const accent = options.color || components.content.kicker;
  const layout = vcNumberedInsightLayout(values.length, options.h || 4.5, options.fontSize);
  values.forEach((bullet, index) => {
    const y = options.y + index * layout.itemHeight;
    slide.addText(String(index + 1).padStart(2, "0"), {
      x: 0.82,
      y: y + 0.08,
      w: 0.65,
      h: 0.38,
      fontFace: fonts.heading,
      fontSize: 18,
      bold: true,
      color: accent,
      margin: 0
    });
    slide.addText(stripVcBulletOrdinal(bullet), {
      x: 1.65,
      y,
      w: options.textWidth || 10.4,
      h: layout.itemHeight - 0.15,
      fontFace: fonts.body,
      fontSize: layout.fontSize,
      bold: values.length === 1,
      color: components.content.body,
      margin: 0,
      fit: "shrink",
      valign: "middle"
    });
    if (index < values.length - 1) {
      slide.addShape(presentation.ShapeType.line, {
        x: 1.65,
        y: y + layout.itemHeight - 0.08,
        w: options.textWidth ? Math.max(0.5, options.textWidth - 0.15) : 10.25,
        h: 0,
        line: { color: components.content.divider, width: 0.7 }
      });
    }
  });
}

function vcNumberedInsightLayout(count, availableHeight = 4.5, requestedFontSize) {
  const safeCount = Math.max(1, count || 0);
  const maximumItemHeight = safeCount === 1 ? 3.1 : safeCount === 2 ? 2.05 : safeCount === 3 ? 1.45 : 1.05;
  const itemHeight = Math.min(maximumItemHeight, availableHeight / safeCount);
  const defaultFontSize = safeCount === 1 ? 25 : safeCount === 2 ? 21 : safeCount === 3 ? 20 : 19;
  return {
    fontSize: Math.max(defaultFontSize, Number(requestedFontSize) || 0),
    itemHeight
  };
}

function addVcTakeaway(slide, value, y, options = {}) {
  if (!value) return;
  const layout = vcTakeawayLayout(value);
  const availableHeight = Math.max(0.52, 6.84 - y);
  slide.addText(value, {
    x: 0.82,
    y,
    w: 11.5,
    h: Math.min(Number(options.height) || layout.height, availableHeight),
    fontFace: VC_PRESENTATION_THEME.fonts.heading,
    fontSize: Number(options.fontSize) || layout.fontSize,
    bold: true,
    color: VC_PRESENTATION_THEME.components.callout.text,
    margin: 0,
    fit: "shrink"
  });
}

function addVcNarrativeTakeaway(slide, presentation, value, y, options = {}) {
  if (!value) return;
  const accent = options.color || VC_PRESENTATION_THEME.components.content.kicker;
  const layout = vcTakeawayLayout(value);
  slide.addShape(presentation.ShapeType.line, {
    x: 0.82,
    y: y - 0.18,
    w: 11.5,
    h: 0,
    line: { color: VC_PRESENTATION_THEME.components.content.divider, width: 0.7 }
  });
  slide.addShape(presentation.ShapeType.line, {
    x: 0.82,
    y: y - 0.18,
    w: 0.92,
    h: 0,
    line: { color: accent, width: 2.4 }
  });
  slide.addText("核心判断", {
    x: 0.82,
    y: y + 0.02,
    w: 1.05,
    h: 0.24,
    fontFace: VC_PRESENTATION_THEME.fonts.heading,
    fontSize: 10,
    bold: true,
    color: accent,
    charSpacing: 0.6,
    margin: 0
  });
  slide.addText(value, {
    x: 1.95,
    y,
    w: 10.37,
    h: Math.min(Number(options.height) || layout.height, Math.max(0.52, 6.84 - y)),
    fontFace: VC_PRESENTATION_THEME.fonts.heading,
    fontSize: Number(options.fontSize) || layout.fontSize,
    bold: true,
    color: VC_PRESENTATION_THEME.components.callout.text,
    margin: 0,
    fit: "shrink"
  });
}

function vcNarrativeContentLayout(contentY, takeaway = "") {
  if (!takeaway) {
    return { contentHeight: Math.max(0.9, 6.3 - contentY), takeawayY: null };
  }
  const takeawayLayout = vcTakeawayLayout(takeaway);
  const takeawayY = 6.76 - takeawayLayout.height;
  return {
    contentHeight: Math.max(0.9, takeawayY - contentY - 0.32),
    takeawayLayout,
    takeawayY
  };
}

function vcTakeawayLayout(value = "") {
  const length = Array.from(String(value || "")).length;
  if (length > 140) return { fontSize: 16, height: 1.08 };
  if (length > 72) return { fontSize: 17, height: 0.82 };
  return { fontSize: 18, height: 0.52 };
}

function vcCoverTitleSize(value = "") {
  const length = String(value || "").length;
  if (length > 42) return 42;
  if (length > 28) return 48;
  return 54;
}

function formatVcDate(value) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function vcRoleColor(role = "") {
  const colors = VC_PRESENTATION_THEME.colors;
  return {
    china: colors.china,
    overseas: colors.overseas,
    orange: colors.orange,
    blue: colors.blue,
    positive: colors.green,
    green: colors.green,
    risk: colors.red,
    red: colors.red,
    navy: colors.navy
  }[role] || colors.blue;
}

function vcRolePaleColor(role = "") {
  const colors = VC_PRESENTATION_THEME.colors;
  return {
    china: colors.paleOrange,
    orange: colors.paleOrange,
    positive: colors.paleGreen,
    green: colors.paleGreen,
    risk: colors.paleRed,
    red: colors.paleRed
  }[role] || colors.paleBlue;
}

module.exports = {
  addVcContentSlide,
  addVcNarrativeTakeaway,
  addVcTakeaway,
  formatVcDate,
  renderVcLabelledList,
  renderVcNumberedInsights,
  renderVcSimpleBullets,
  stripVcBulletOrdinal,
  vcRoleColor,
  vcRolePaleColor,
  vcTakeawayLayout,
  vcCoverTitleSize,
  vcContentTitleLayout,
  vcNumberedInsightLayout,
  vcNarrativeContentLayout,
  vcSimpleBulletLayout
};
