"use strict";

const PptxGenJS = require("pptxgenjs");
const { PRESENTATION_THEME, applyPresentationTheme } = require("./presentation-theme.js");
const { VC_PRESENTATION_PROFILE } = require("./entry-presentation-ai-plan-schema.js");
const { createEntryPresentationVcRenderer } = require("./entry-presentation-vc-renderer.js");
const {
  reportPresentationSlideProgress
} = require("./presentation-render-progress.js");

function createEntryPresentationRenderer({
  createPresentation = () => new PptxGenJS(),
  vcRenderer = createEntryPresentationVcRenderer({ createPresentation })
} = {}) {
  async function render(plan = {}, context = {}) {
    if (plan.profile === VC_PRESENTATION_PROFILE) return vcRenderer.render(plan, context);
    const presentation = applyPresentationTheme(createPresentation(), plan);
    const slides = plan.slides || [];
    for (const [index, slidePlan] of slides.entries()) {
      renderSlide(presentation, slidePlan, plan);
      reportPresentationSlideProgress(context, slidePlan, index, slides.length);
    }
    return presentation.write({ outputType: "nodebuffer", compression: true });
  }

  return { render };
}

function renderSlide(presentation, slidePlan, plan) {
  if (slidePlan.kind === "cover") return renderCoverSlide(presentation, slidePlan);
  if (slidePlan.kind === "chart") return renderChartSlide(presentation, slidePlan, plan);
  if (slidePlan.kind === "table") return renderTableSlide(presentation, slidePlan, plan);
  if (slidePlan.kind === "sources") return renderSourcesSlide(presentation, slidePlan, plan);
  return renderBulletSlide(presentation, slidePlan, plan);
}

function renderChartSlide(presentation, slidePlan, plan) {
  const slide = addContentSlide(presentation, slidePlan, plan);
  addContentCard(slide, presentation, 1.62, 4.95);
  const isDoughnut = slidePlan.chartType === "doughnut";
  const chartType = isDoughnut ? presentation.ChartType.doughnut : presentation.ChartType.bar;
  const series = (slidePlan.series || []).map((item) => ({
    name: String(item.name || "事件数"),
    labels: (item.labels || []).map(String),
    values: (item.values || []).map(Number)
  }));
  slide.addChart(chartType, series, {
    x: 1.02,
    y: 1.84,
    w: 11.1,
    h: 4.38,
    ...(isDoughnut ? {
      holeSize: 58,
      showLegend: true,
      legendPos: "r",
      showLabel: true,
      showPercent: true,
      showValue: false,
      dataLabelPosition: "bestFit"
    } : {
      barDir: slidePlan.chartType === "column" ? "col" : "bar",
      grouping: "clustered",
      showLegend: series.length > 1,
      legendPos: "b",
      showValue: true,
      dataLabelPosition: "outEnd",
      catAxisLabelFontFace: PRESENTATION_THEME.fonts.body,
      catAxisLabelFontSize: 13,
      valAxisLabelFontFace: PRESENTATION_THEME.fonts.body,
      valAxisLabelFontSize: 11,
      valAxisMinVal: 0,
      valGridLine: { color: PRESENTATION_THEME.colors.border, width: 0.6 }
    }),
    chartColors: [
      PRESENTATION_THEME.colors.blue,
      PRESENTATION_THEME.colors.cyan,
      PRESENTATION_THEME.colors.positive,
      "6C63FF",
      "F59E0B",
      "E0527D"
    ],
    dataLabelColor: PRESENTATION_THEME.colors.ink,
    dataLabelFontFace: PRESENTATION_THEME.fonts.body,
    dataLabelFontSize: 11,
    showTitle: false,
    showCatAxisTitle: false,
    showValAxisTitle: false,
    showBorder: false,
    showSerName: series.length > 1,
    showLeaderLines: isDoughnut
  });
  return slide;
}

function renderCoverSlide(presentation, slidePlan) {
  const { colors, fonts, width, height } = PRESENTATION_THEME;
  const slide = presentation.addSlide();
  slide.background = { color: colors.navy };
  slide.addShape(presentation.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 0.16,
    h: height,
    line: { color: colors.cyan, transparency: 100 },
    fill: { color: colors.cyan }
  });
  slide.addText("ENTERPRISE WIKI · RESEARCH DECK", {
    x: 0.9,
    y: 0.72,
    w: 5.8,
    h: 0.28,
    fontFace: fonts.heading,
    fontSize: 10,
    bold: true,
    color: "73B3FF",
    charSpacing: 1.8,
    margin: 0
  });
  slide.addText(slidePlan.title || "研究报告", {
    x: 0.9,
    y: 1.55,
    w: 10.8,
    h: 1.65,
    fontFace: fonts.heading,
    fontSize: fitCoverTitleFont(slidePlan.title),
    bold: true,
    color: colors.white,
    breakLine: false,
    valign: "mid",
    margin: 0,
    fit: "shrink"
  });
  if (slidePlan.subtitle) {
    slide.addText(slidePlan.subtitle, {
      x: 0.92,
      y: 3.52,
      w: 8.9,
      h: 1.18,
      fontFace: fonts.body,
      fontSize: 18,
      color: "C9D6EF",
      breakLine: false,
      valign: "top",
      margin: 0,
      fit: "shrink",
      lineSpacingMultiple: 1.12
    });
  }
  renderCoverTags(slide, presentation, slidePlan.tags || []);
  slide.addText(formatGeneratedDate(slidePlan.generatedAt), {
    x: 0.92,
    y: height - 0.72,
    w: 3.2,
    h: 0.22,
    fontFace: fonts.body,
    fontSize: 9,
    color: "7F91B2",
    margin: 0
  });
  slide.addShape(presentation.ShapeType.arc, {
    x: width - 3.2,
    y: 0.4,
    w: 3.8,
    h: 3.8,
    adjustPoint: 0.25,
    rotate: 24,
    line: { color: "21447C", transparency: 28, width: 2 },
    fill: { color: colors.navy, transparency: 100 }
  });
  return slide;
}

function renderBulletSlide(presentation, slidePlan, plan) {
  const slide = addContentSlide(presentation, slidePlan, plan);
  const bullets = Array.isArray(slidePlan.bullets) ? slidePlan.bullets : [];
  const cardY = 1.62;
  const cardH = 4.95;
  addContentCard(slide, presentation, cardY, cardH);
  const itemGap = 0.12;
  const itemHeight = Math.min(0.82, (cardH - 0.52 - itemGap * Math.max(0, bullets.length - 1)) / Math.max(1, bullets.length));
  bullets.forEach((bullet, index) => {
    const y = cardY + 0.28 + index * (itemHeight + itemGap);
    slide.addShape(presentation.ShapeType.ellipse, {
      x: 1.02,
      y: y + 0.12,
      w: 0.12,
      h: 0.12,
      line: { color: PRESENTATION_THEME.colors.cyan, transparency: 100 },
      fill: { color: PRESENTATION_THEME.colors.cyan }
    });
    slide.addText(String(bullet || ""), {
      x: 1.28,
      y,
      w: 10.75,
      h: itemHeight,
      fontFace: PRESENTATION_THEME.fonts.body,
      fontSize: bulletFontSize(bullets.length, bullet),
      color: PRESENTATION_THEME.colors.ink,
      margin: 0,
      breakLine: false,
      valign: "mid",
      fit: "shrink",
      lineSpacingMultiple: 1.05
    });
  });
  return slide;
}

function renderTableSlide(presentation, slidePlan, plan) {
  const slide = addContentSlide(presentation, slidePlan, plan);
  addContentCard(slide, presentation, 1.62, 4.95);
  const { colors, fonts } = PRESENTATION_THEME;
  const headers = (slidePlan.headers || []).map((text) => ({
    text: String(text || ""),
    options: { bold: true, color: colors.white, fill: colors.blue, align: "center", valign: "mid" }
  }));
  const rows = (slidePlan.rows || []).map((row, rowIndex) => row.map((text) => ({
    text: String(text || ""),
    options: {
      color: colors.ink,
      fill: rowIndex % 2 ? "F7F9FC" : colors.white,
      valign: "mid"
    }
  })));
  slide.addTable([headers, ...rows], {
    x: 0.94,
    y: 1.92,
    w: 11.45,
    h: 4.25,
    fontFace: fonts.body,
    fontSize: tableFontSize(headers.length),
    color: colors.ink,
    border: { type: "solid", color: colors.border, pt: 0.65 },
    margin: 0.08,
    rowH: 0.48,
    autoFit: false,
    breakLine: false
  });
  return slide;
}

function renderSourcesSlide(presentation, slidePlan, plan) {
  const slide = addContentSlide(presentation, slidePlan, plan);
  const sources = Array.isArray(slidePlan.sources) ? slidePlan.sources : [];
  if (!sources.length) {
    addContentCard(slide, presentation, 1.65, 2.0);
    slide.addText(slidePlan.note || "暂无可展示来源。", {
      x: 1.05,
      y: 2.15,
      w: 10.9,
      h: 0.8,
      fontFace: PRESENTATION_THEME.fonts.body,
      fontSize: 17,
      color: PRESENTATION_THEME.colors.muted,
      margin: 0,
      align: "center",
      valign: "mid"
    });
    return slide;
  }
  sources.forEach((source, index) => renderSourceRow(slide, presentation, source, index));
  return slide;
}

function addContentSlide(presentation, slidePlan, plan) {
  const slide = presentation.addSlide("EW_CONTENT");
  const { colors, fonts } = PRESENTATION_THEME;
  slide.addText(slidePlan.kicker || plan.entryType || "RESEARCH", {
    x: 0.74,
    y: 0.42,
    w: 2.6,
    h: 0.22,
    fontFace: fonts.heading,
    fontSize: 8.5,
    bold: true,
    color: colors.cyan,
    charSpacing: 1.1,
    margin: 0
  });
  slide.addText(slidePlan.title || "内容", {
    x: 0.74,
    y: 0.72,
    w: 11.5,
    h: 0.58,
    fontFace: fonts.heading,
    fontSize: 35,
    bold: true,
    color: colors.navy,
    margin: 0,
    fit: "shrink"
  });
  slide.addShape(presentation.ShapeType.line, {
    x: 0.74,
    y: 1.39,
    w: 0.74,
    h: 0,
    line: { color: colors.cyan, width: 3, beginArrowType: "none", endArrowType: "none" }
  });
  return slide;
}

function addContentCard(slide, presentation, y, h) {
  slide.addShape(presentation.ShapeType.roundRect, {
    x: 0.72,
    y,
    w: 11.88,
    h,
    rectRadius: 0.08,
    line: { color: PRESENTATION_THEME.colors.border, width: 0.8 },
    fill: { color: PRESENTATION_THEME.colors.white },
    shadow: { type: "outer", color: "B6C4DB", blur: 1, angle: 45, distance: 1, opacity: 0.16 }
  });
}

function renderSourceRow(slide, presentation, source, index) {
  const { colors, fonts } = PRESENTATION_THEME;
  const y = 1.58 + index * 0.7;
  slide.addShape(presentation.ShapeType.roundRect, {
    x: 0.76,
    y,
    w: 0.78,
    h: 0.48,
    rectRadius: 0.04,
    line: { color: colors.sky, transparency: 100 },
    fill: { color: colors.sky }
  });
  slide.addText(source.code || `REF${index + 1}`, {
    x: 0.82,
    y: y + 0.13,
    w: 0.66,
    h: 0.18,
    fontFace: fonts.heading,
    fontSize: 8,
    bold: true,
    color: colors.blue,
    align: "center",
    margin: 0,
    fit: "shrink"
  });
  slide.addText(source.title || "来源", {
    x: 1.72,
    y: y - 0.01,
    w: 9.85,
    h: 0.28,
    fontFace: fonts.heading,
    fontSize: 11.5,
    bold: true,
    color: colors.ink,
    margin: 0,
    fit: "shrink",
    hyperlink: source.url ? { url: source.url } : undefined
  });
  slide.addText(source.detail || "", {
    x: 1.72,
    y: y + 0.31,
    w: 9.85,
    h: 0.18,
    fontFace: fonts.body,
    fontSize: 8.5,
    color: colors.muted,
    margin: 0,
    fit: "shrink"
  });
}

function renderCoverTags(slide, presentation, tags) {
  let x = 0.92;
  tags.slice(0, 3).forEach((tag) => {
    const width = Math.min(2.1, Math.max(0.82, String(tag).length * 0.19 + 0.46));
    slide.addShape(presentation.ShapeType.roundRect, {
      x,
      y: 5.18,
      w: width,
      h: 0.36,
      rectRadius: 0.04,
      line: { color: "34548D", width: 0.6 },
      fill: { color: "132750" }
    });
    slide.addText(String(tag), {
      x: x + 0.08,
      y: 5.27,
      w: width - 0.16,
      h: 0.14,
      fontFace: PRESENTATION_THEME.fonts.body,
      fontSize: 8.5,
      color: "BFD2F3",
      align: "center",
      margin: 0,
      fit: "shrink"
    });
    x += width + 0.14;
  });
}

function fitCoverTitleFont(value = "") {
  const length = String(value || "").length;
  if (length > 44) return 42;
  if (length > 28) return 48;
  return 54;
}

function bulletFontSize(count, value = "") {
  if (count <= 3 && String(value).length < 70) return 19;
  if (count <= 4) return 17;
  return 16;
}

function tableFontSize(columnCount) {
  if (columnCount >= 6) return 9.5;
  if (columnCount >= 5) return 10.5;
  return 11.5;
}

function formatGeneratedDate(value) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

module.exports = {
  createEntryPresentationRenderer,
  renderSlide
};
