"use strict";

const { VC_PRESENTATION_THEME } = require("./presentation-vc-theme.js");
const {
  addVcContentSlide,
  addVcNarrativeTakeaway,
  renderVcNumberedInsights,
  renderVcSimpleBullets,
  vcNarrativeContentLayout,
  vcRoleColor
} = require("./entry-presentation-vc-renderer-support.js");
const {
  joinPresentationBulletGroup,
  mergePresentationBulletContinuations,
  normalizePresentationBulletGroups
} = require("./presentation-bullet-grouping.js");

function renderVcNarrativeLayout(presentation, slidePlan, plan, assets = {}) {
  const layoutId = String(slidePlan.resolvedLayout?.layoutId || "");
  if (layoutId === "timeline-native") return renderTimeline(presentation, slidePlan, plan);
  if (layoutId === "matrix-native") return renderMatrix(presentation, slidePlan, plan);
  if (slidePlan.kind === "thesis") return renderThesis(presentation, slidePlan, plan, assets);
  if (layoutId === "bullets-focus") return renderBulletFocus(presentation, slidePlan, plan, assets);
  if (layoutId === "bullets-grouped") return renderBulletGroups(presentation, slidePlan, plan);
  if (layoutId === "bullets-split") return renderBulletSplit(presentation, slidePlan, plan);
  if (layoutId === "bullets-list") return renderBulletList(presentation, slidePlan, plan);
  return renderNumberedBullets(presentation, slidePlan, plan);
}

function renderThesis(presentation, slidePlan, plan, assets = {}) {
  const illustrated = Boolean(assets.thesisImagePath);
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan, {
    backgroundImagePath: assets.thesisImagePath,
    titleWidth: illustrated ? 6.15 : undefined
  });
  const { colors, fonts, components } = VC_PRESENTATION_THEME;
  const takeaway = distinctNarrativeTakeaway(slidePlan.takeaway, [slidePlan.statement]);
  const contentLayout = vcNarrativeContentLayout(contentY, takeaway);
  slide.addText(slidePlan.statement || slidePlan.takeaway || "", {
    x: 0.82,
    y: contentY,
    w: illustrated ? 5.7 : 11.15,
    h: 1.25,
    fontFace: fonts.heading,
    fontSize: 28,
    bold: true,
    color: components.content.title,
    margin: 0,
    fit: "shrink",
    valign: "middle"
  });
  slide.addShape(presentation.ShapeType.line, {
    x: 0.84,
    y: contentY + 1.5,
    w: 0.9,
    h: 0,
    line: { color: colors.blue, width: 4 }
  });
  renderVcSimpleBullets(slide, presentation, slidePlan.support || [], {
    y: contentY + 1.83,
    h: Math.max(0.9, contentLayout.contentHeight - 1.83),
    fontSize: 20,
    textWidth: illustrated ? 5.2 : undefined
  });
  addVcNarrativeTakeaway(slide, presentation, takeaway, contentLayout.takeawayY, {
    color: narrativeAccent(slidePlan)
  });
  return slide;
}

function renderNumberedBullets(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const takeaway = distinctNarrativeTakeaway(slidePlan.takeaway, slidePlan.bullets);
  const contentLayout = vcNarrativeContentLayout(contentY, takeaway);
  renderVcNumberedInsights(slide, presentation, slidePlan.bullets || [], {
    y: contentY,
    h: contentLayout.contentHeight,
    fontSize: 19,
    color: narrativeAccent(slidePlan)
  });
  addVcNarrativeTakeaway(slide, presentation, takeaway, contentLayout.takeawayY, {
    color: narrativeAccent(slidePlan)
  });
  return slide;
}

function renderBulletList(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const takeaway = distinctNarrativeTakeaway(slidePlan.takeaway, slidePlan.bullets);
  const contentLayout = vcNarrativeContentLayout(contentY, takeaway);
  renderVcSimpleBullets(slide, presentation, slidePlan.bullets || [], {
    y: contentY,
    h: contentLayout.contentHeight,
    fontSize: 19,
    color: narrativeAccent(slidePlan)
  });
  addVcNarrativeTakeaway(slide, presentation, takeaway, contentLayout.takeawayY, {
    color: narrativeAccent(slidePlan)
  });
  return slide;
}

function renderBulletGroups(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { fonts, components } = VC_PRESENTATION_THEME;
  const groups = normalizePresentationBulletGroups(slidePlan).slice(0, 3);
  const accent = narrativeAccent(slidePlan);
  const takeaway = distinctNarrativeTakeaway(slidePlan.takeaway, slidePlan.bullets);
  const contentLayout = vcNarrativeContentLayout(contentY, takeaway);
  const gap = groups.length <= 2 ? 0.32 : 0.2;
  const availableHeight = contentLayout.contentHeight;
  const groupHeight = (availableHeight - gap * Math.max(0, groups.length - 1)) / Math.max(1, groups.length);
  groups.forEach((group, index) => {
    const y = contentY + index * (groupHeight + gap);
    const content = splitGroupedBulletHeading(group.heading, joinPresentationBulletGroup(group));
    slide.addShape(presentation.ShapeType.line, {
      x: 0.9,
      y: y + 0.08,
      w: 0,
      h: groupHeight - 0.18,
      line: { color: accent, width: 3 }
    });
    slide.addText(content.heading || `公司 ${index + 1}`, {
      x: 1.18,
      y,
      w: 10.95,
      h: 0.38,
      fontFace: fonts.heading,
      fontSize: groups.length <= 2 ? 22 : 19,
      bold: true,
      color: components.content.title,
      margin: 0,
      fit: "shrink"
    });
    slide.addText(content.body, {
      x: 1.18,
      y: y + 0.48,
      w: 10.95,
      h: groupHeight - 0.54,
      fontFace: fonts.body,
      fontSize: groups.length <= 2 ? 17 : 16,
      color: components.content.body,
      margin: 0,
      fit: "shrink",
      valign: "top"
    });
  });
  addVcNarrativeTakeaway(slide, presentation, takeaway, contentLayout.takeawayY, { color: accent });
  return slide;
}

function splitGroupedBulletHeading(explicitHeading = "", value = "") {
  const heading = String(explicitHeading || "").trim();
  if (heading) return { heading, body: String(value || "").trim() };
  const text = String(value || "").trim();
  const match = text.match(/^([^（(：:]{1,36})(?=[（(：:])/);
  if (!match) return { heading: "重点公司", body: text };
  return {
    heading: match[1].trim(),
    body: text.slice(match[1].length).trim()
  };
}

function renderBulletFocus(presentation, slidePlan, plan, assets = {}) {
  const illustrated = Boolean(assets.thesisImagePath);
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan, {
    backgroundImagePath: assets.thesisImagePath,
    titleWidth: illustrated ? 6.15 : undefined
  });
  const { fonts, components } = VC_PRESENTATION_THEME;
  const value = String(slidePlan.bullets?.[0] || slidePlan.takeaway || "");
  const accent = narrativeAccent(slidePlan);
  const takeaway = distinctNarrativeTakeaway(slidePlan.takeaway, [value]);
  const contentLayout = vcNarrativeContentLayout(contentY, takeaway);
  slide.addShape(presentation.ShapeType.line, {
    x: 1.02,
    y: contentY + 0.45,
    w: 0,
    h: Math.min(2.85, contentLayout.contentHeight - 0.35),
    line: { color: accent, width: 5 }
  });
  slide.addText(value, {
    x: 1.5,
    y: contentY + 0.35,
    w: illustrated ? 5.15 : 9.95,
    h: Math.min(3.0, contentLayout.contentHeight - 0.25),
    fontFace: fonts.heading,
    fontSize: 28,
    bold: true,
    color: components.content.title,
    margin: 0,
    fit: "shrink",
    valign: "middle"
  });
  addVcNarrativeTakeaway(slide, presentation, takeaway, contentLayout.takeawayY, { color: accent });
  return slide;
}

function renderBulletSplit(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { colors, fonts, components } = VC_PRESENTATION_THEME;
  const values = buildVcSplitCardItems(slidePlan.bullets || []).slice(0, 4);
  const accent = narrativeAccent(slidePlan);
  const takeaway = distinctNarrativeTakeaway(slidePlan.takeaway, slidePlan.bullets);
  const contentLayout = vcNarrativeContentLayout(contentY, takeaway);
  const cards = vcSplitCardLayout(values.length, contentY, contentY + contentLayout.contentHeight);
  values.forEach((value, index) => {
    const card = cards[index];
    slide.addShape(presentation.ShapeType.line, {
      x: card.x,
      y: card.y,
      w: card.w,
      h: 0,
      line: { color: index % 2 ? colors.orange : accent, width: 2.4 }
    });
    if (value.heading) {
      slide.addText(value.heading, {
        x: card.x,
        y: card.y + 0.2,
        w: card.w,
        h: 0.38,
        fontFace: fonts.heading,
        fontSize: 19,
        bold: true,
        color: accent,
        margin: 0,
        fit: "shrink"
      });
    }
    slide.addText(value.body, {
      x: card.x,
      y: card.y + (value.heading ? 0.76 : 0.28),
      w: card.w,
      h: card.h - (value.heading ? 0.82 : 0.32),
      fontFace: fonts.body,
      fontSize: values.length <= 2 ? 19 : 16,
      color: components.content.body,
      margin: 0,
      fit: "shrink",
      valign: "top"
    });
  });
  addVcNarrativeTakeaway(slide, presentation, takeaway, contentLayout.takeawayY, { color: accent });
  return slide;
}

function buildVcSplitCardItems(values = []) {
  const merged = mergePresentationBulletContinuations(values)
    .map((value) => String(value || "").replace(/^\s*\d+[.、]\s*/, "").trim())
    .filter(Boolean);
  return merged.map((value) => {
    const labelled = value.match(/^([^：:]{1,16})[：:]\s*(.+)$/s);
    if (!labelled) return { heading: "", body: value };
    return { heading: labelled[1].trim(), body: labelled[2].trim() };
  });
}

function vcSplitCardLayout(count, contentY, contentBottom = 6.3) {
  const left = 0.82;
  const gap = 0.22;
  const columnWidth = 5.74;
  const fullWidth = columnWidth * 2 + gap;
  const top = contentY + 0.16;
  const availableHeight = Math.max(1.2, contentBottom - top);
  if (count === 3) {
    const topHeight = 2.48;
    return [
      { x: left, y: top, w: columnWidth, h: topHeight },
      { x: left + columnWidth + gap, y: top, w: columnWidth, h: topHeight },
      { x: left, y: top + topHeight + gap, w: fullWidth, h: availableHeight - topHeight - gap }
    ];
  }
  if (count <= 2) {
    return Array.from({ length: count }, (_value, index) => ({
      x: left + index * (columnWidth + gap),
      y: top,
      w: columnWidth,
      h: Math.min(2.55, availableHeight)
    }));
  }
  const rowHeight = (availableHeight - gap) / 2;
  return Array.from({ length: count }, (_value, index) => ({
    x: left + (index % 2) * (columnWidth + gap),
    y: top + Math.floor(index / 2) * (rowHeight + gap),
    w: columnWidth,
    h: rowHeight
  }));
}

function distinctNarrativeTakeaway(value = "", bodyValues = []) {
  const takeaway = normalizeComparableText(value);
  if (!takeaway) return "";
  const body = (bodyValues || []).map(normalizeComparableText).filter(Boolean);
  return body.some((item) => item === takeaway) ? "" : String(value || "").trim();
}

function normalizeComparableText(value = "") {
  return String(value || "").replace(/[\s，。；：、,.!:;]+/g, "").trim();
}

function renderTimeline(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { fonts, components } = VC_PRESENTATION_THEME;
  const items = (slidePlan.timeline || []).slice(0, 6);
  const accent = narrativeAccent(slidePlan);
  const left = 1.1;
  const right = 12.1;
  const y = contentY + 1.65;
  const step = (right - left) / Math.max(1, items.length - 1);
  slide.addShape(presentation.ShapeType.line, {
    x: left,
    y,
    w: right - left,
    h: 0,
    line: { color: components.content.divider, width: 2 }
  });
  items.forEach((item, index) => {
    const x = left + index * step;
    slide.addShape(presentation.ShapeType.ellipse, {
      x: x - 0.08,
      y: y - 0.08,
      w: 0.16,
      h: 0.16,
      line: { color: accent, width: 1 },
      fill: { color: accent }
    });
    slide.addText(String(item.date || ""), {
      x: x - 0.78,
      y: y - 0.66,
      w: 1.56,
      h: 0.3,
      fontFace: fonts.heading,
      fontSize: 14,
      bold: true,
      color: accent,
      align: "center",
      margin: 0,
      fit: "shrink"
    });
    slide.addText(String(item.label || ""), {
      x: x - 0.88,
      y: y + 0.38,
      w: 1.76,
      h: 1.45,
      fontFace: fonts.body,
      fontSize: 16,
      color: components.content.body,
      align: "center",
      margin: 0,
      fit: "shrink",
      valign: "top"
    });
  });
  return slide;
}

function renderMatrix(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { fonts, components } = VC_PRESENTATION_THEME;
  const matrix = slidePlan.matrix || { items: [] };
  const left = 1.28;
  const top = contentY + 0.35;
  const width = 10.2;
  const height = 3.95;
  slide.addShape(presentation.ShapeType.line, {
    x: left,
    y: top + height,
    w: width,
    h: 0,
    line: { color: components.content.body, width: 1.4, beginArrowType: "none", endArrowType: "triangle" }
  });
  slide.addShape(presentation.ShapeType.line, {
    x: left,
    y: top + height,
    w: 0,
    h: -height,
    line: { color: components.content.body, width: 1.4, beginArrowType: "none", endArrowType: "triangle" }
  });
  slide.addText(String(matrix.xLabel || ""), {
    x: left + width - 1.8,
    y: top + height + 0.18,
    w: 1.8,
    h: 0.3,
    fontFace: fonts.body,
    fontSize: 14,
    color: components.content.muted,
    align: "right",
    margin: 0
  });
  slide.addText(String(matrix.yLabel || ""), {
    x: left - 0.92,
    y: top - 0.1,
    w: 1.5,
    h: 0.3,
    fontFace: fonts.body,
    fontSize: 14,
    color: components.content.muted,
    margin: 0
  });
  (matrix.items || []).slice(0, 9).forEach((item, index) => {
    const x = left + clampPercent(item.x) * width - 0.08;
    const y = top + height - clampPercent(item.y) * height - 0.08;
    const accent = vcRoleColor(item.colorRole || (index % 2 ? "orange" : "blue"));
    slide.addShape(presentation.ShapeType.ellipse, {
      x,
      y,
      w: 0.16,
      h: 0.16,
      line: { color: accent, width: 1 },
      fill: { color: accent }
    });
    slide.addText(String(item.label || ""), {
      x: x + 0.16,
      y: y - 0.12,
      w: 1.65,
      h: 0.44,
      fontFace: fonts.body,
      fontSize: 14,
      color: components.content.body,
      margin: 0,
      fit: "shrink"
    });
  });
  return slide;
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Number(value) || 0)) / 100;
}

function narrativeAccent(slidePlan) {
  return vcRoleColor(slidePlan.role === "risk" ? "risk" : slidePlan.colorRole);
}

module.exports = {
  buildVcSplitCardItems,
  vcSplitCardLayout,
  renderVcNarrativeLayout
};
