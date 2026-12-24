"use strict";

const PptxGenJS = require("pptxgenjs");
const {
  VC_PRESENTATION_THEME,
  applyVcPresentationTheme
} = require("./presentation-vc-theme.js");
const {
  addVcContentSlide,
  addVcTakeaway,
  renderVcLabelledList,
  renderVcNumberedInsights,
  vcRoleColor
} = require("./entry-presentation-vc-renderer-support.js");
const {
  renderVcNarrativeLayout
} = require("./entry-presentation-vc-layout-renderer.js");
const {
  renderVcSectionSlide
} = require("./entry-presentation-vc-section-renderer.js");
const {
  renderVcTable
} = require("./entry-presentation-vc-table-renderer.js");
const {
  resolveEngineerNotebookIllustrationAssets
} = require("./presentation-engineer-notebook-assets.js");
const {
  coverDisplayTitle,
  renderVcCover,
  resolveCoverCadence
} = require("./entry-presentation-vc-cover-renderer.js");
const {
  MAX_ILLUSTRATED_TITLE_VISUAL_UNITS,
  isPresentationTitleWithinBudget
} = require("./presentation-title-policy.js");
const {
  reportPresentationSlideProgress
} = require("./presentation-render-progress.js");

function createEntryPresentationVcRenderer(options = {}) {
  const createPresentation = options.createPresentation || (() => new PptxGenJS());
  const illustrationAssets = resolveEngineerNotebookIllustrationAssets(options);
  async function render(plan = {}, context = {}) {
    const presentation = applyVcPresentationTheme(createPresentation(), plan);
    const selectNarrativeIllustration = createNarrativeIllustrationSelector();
    const slides = plan.slides || [];
    for (const [index, slidePlan] of slides.entries()) {
      renderVcSlide(presentation, slidePlan, plan, {
        ...illustrationAssets,
        thesisImagePath: selectNarrativeIllustration(slidePlan)
          ? illustrationAssets.thesisImagePath
          : ""
      });
      reportPresentationSlideProgress(context, slidePlan, index, slides.length);
    }
    return presentation.write({ outputType: "nodebuffer", compression: true });
  }
  return { render };
}

function createNarrativeIllustrationSelector(maximum = 3) {
  const usedGroups = new Set();
  let count = 0;
  return (slidePlan = {}) => {
    const layoutId = String(slidePlan.resolvedLayout?.layoutId || "");
    if (slidePlan.kind !== "thesis" && layoutId !== "bullets-focus") return false;
    if (!isPresentationTitleWithinBudget(slidePlan.title, MAX_ILLUSTRATED_TITLE_VISUAL_UNITS)) return false;
    const groupId = String(slidePlan.visualGroupId || slidePlan.layoutIntent?.groupId || slidePlan.slideId || "content");
    if (/risk|source|method/i.test(groupId) || usedGroups.has(groupId) || count >= maximum) return false;
    usedGroups.add(groupId);
    count += 1;
    return true;
  };
}

function renderVcSlide(presentation, slidePlan, plan, assets = {}) {
  if (slidePlan.kind === "cover") return renderVcCover(presentation, slidePlan, assets);
  if (slidePlan.kind === "section") return renderVcSectionSlide(presentation, slidePlan, assets);
  if (slidePlan.kind === "thesis") return renderVcNarrativeLayout(presentation, slidePlan, plan, assets);
  if (slidePlan.kind === "metrics") return renderMetrics(presentation, slidePlan, plan);
  if (slidePlan.kind === "chart") return renderChart(presentation, slidePlan, plan);
  if (slidePlan.kind === "table") return renderVcTable(presentation, slidePlan, plan);
  if (slidePlan.kind === "deal") return renderDeal(presentation, slidePlan, plan);
  if (slidePlan.kind === "sources") return renderSources(presentation, slidePlan, plan, assets);
  return renderVcNarrativeLayout(presentation, slidePlan, plan, assets);
}

function renderMetrics(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { fonts } = VC_PRESENTATION_THEME;
  const metricsTheme = VC_PRESENTATION_THEME.components.metrics;
  const metrics = (slidePlan.metrics || []).slice(0, 4);
  const gap = 0.22;
  const width = (11.75 - gap * Math.max(0, metrics.length - 1)) / Math.max(1, metrics.length);
  metrics.forEach((metric, index) => {
    const x = 0.78 + index * (width + gap);
    const metricColor = vcRoleColor(metric.colorRole || (index === 0 ? "navy" : "blue"));
    slide.addShape(presentation.ShapeType.line, {
      x,
      y: contentY + 0.07,
      w: width,
      h: 0,
      line: { color: metricColor, width: 4 }
    });
    slide.addText(metric.value || "-", {
      x,
      y: contentY + 0.37,
      w: width,
      h: 0.82,
      fontFace: fonts.heading,
      fontSize: 30,
      bold: true,
      color: metricColor,
      margin: 0,
      fit: "shrink",
      valign: "middle"
    });
    slide.addText(metric.label || "指标", {
      x,
      y: contentY + 1.37,
      w: width,
      h: 0.34,
      fontFace: fonts.body,
      fontSize: 17,
      bold: true,
      color: metricsTheme.label,
      margin: 0,
      fit: "shrink"
    });
    slide.addText(metric.detail || "", {
      x,
      y: contentY + 1.89,
      w: width,
      h: 1.08,
      fontFace: fonts.body,
      fontSize: 16,
      color: metricsTheme.detail,
      margin: 0,
      fit: "shrink",
      valign: "top"
    });
  });
  addVcTakeaway(slide, slidePlan.takeaway, 5.42);
  return slide;
}

function renderChart(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { fonts } = VC_PRESENTATION_THEME;
  const chartTheme = VC_PRESENTATION_THEME.components.chart;
  const chartTypes = {
    bar: presentation.ChartType.bar,
    column: presentation.ChartType.bar,
    doughnut: presentation.ChartType.doughnut,
    line: presentation.ChartType.line
  };
  const isDoughnut = slidePlan.chartType === "doughnut";
  const series = (slidePlan.series || []).map((item) => ({
    name: String(item.name || "事件数"),
    labels: (item.labels || []).map(String),
    values: (item.values || []).map(Number)
  }));
  const maximumCategoryCount = Math.max(0, ...series.map((item) => item.labels.length));
  slide.addChart(chartTypes[slidePlan.chartType] || presentation.ChartType.bar, series, {
    x: 0.82,
    y: contentY,
    w: slidePlan.takeaway ? 8.4 : 11.55,
    h: 6.4 - contentY,
    ...(isDoughnut ? {
      holeSize: 60,
      showLegend: true,
      legendPos: "b",
      showPercent: true,
      showValue: false,
      dataLabelPosition: "bestFit"
    } : {
      barDir: slidePlan.chartType === "column" ? "col" : "bar",
      grouping: "clustered",
      varyColors: series.length === 1,
      showLegend: series.length > 1,
      legendPos: "b",
      showValue: maximumCategoryCount <= 8,
      dataLabelPosition: "outEnd",
      catAxisLabelFontFace: fonts.body,
      catAxisLabelFontSize: maximumCategoryCount > 8 ? 11 : 16,
      catAxisLabelRotate: maximumCategoryCount > 8 ? -45 : 0,
      valAxisLabelFontFace: fonts.body,
      valAxisLabelFontSize: 16,
      valAxisMinVal: 0,
      valGridLine: { color: chartTheme.gridLine, width: 0.7 }
    }),
    chartColors: (slidePlan.colorRoles || []).length
      ? slidePlan.colorRoles.map(vcRoleColor)
      : chartTheme.palette,
    dataLabelColor: chartTheme.dataLabel,
    dataLabelFontFace: fonts.body,
    dataLabelFontSize: 16,
    showBorder: false,
    showTitle: false
  });
  if (slidePlan.takeaway) {
    slide.addShape(presentation.ShapeType.rect, {
      x: 9.55,
      y: contentY + 0.17,
      w: 2.85,
      h: 3.85,
      line: { color: chartTheme.takeawayFill, transparency: 100 },
      fill: { color: chartTheme.takeawayFill }
    });
    slide.addText("投资含义", {
      x: 9.85,
      y: contentY + 0.51,
      w: 2.2,
      h: 0.3,
      fontFace: fonts.heading,
      fontSize: 16,
      bold: true,
      color: chartTheme.takeawayTitle,
      margin: 0
    });
    slide.addText(slidePlan.takeaway, {
      x: 9.85,
      y: contentY + 1.07,
      w: 2.2,
      h: 2.25,
      fontFace: fonts.body,
      fontSize: 18,
      color: chartTheme.takeawayText,
      margin: 0,
      fit: "shrink",
      valign: "top"
    });
  }
  return slide;
}

function renderDeal(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { fonts } = VC_PRESENTATION_THEME;
  const dealTheme = VC_PRESENTATION_THEME.components.deal;
  const accent = vcRoleColor(slidePlan.colorRole);
  slide.addText(slidePlan.company || "重点交易", {
    x: 0.82,
    y: contentY + 0.05,
    w: 5.1,
    h: 0.72,
    fontFace: fonts.heading,
    fontSize: 30,
    bold: true,
    color: dealTheme.company,
    margin: 0,
    fit: "shrink"
  });
  slide.addText([slidePlan.round, slidePlan.amount].filter(Boolean).join(" · "), {
    x: 0.84,
    y: contentY + 0.9,
    w: 5.3,
    h: 0.42,
    fontFace: fonts.body,
    fontSize: 20,
    bold: true,
    color: accent,
    margin: 0,
    fit: "shrink"
  });
  slide.addText(slidePlan.thesis || "", {
    x: 0.84,
    y: contentY + 1.6,
    w: 5.2,
    h: 2.1,
    fontFace: fonts.heading,
    fontSize: 22,
    bold: true,
    color: dealTheme.thesis,
    margin: 0,
    fit: "shrink",
    valign: "top"
  });
  slide.addShape(presentation.ShapeType.line, {
    x: 6.45,
    y: contentY + 0.17,
    w: 0,
    h: 4.25,
    line: { color: dealTheme.divider, width: 1 }
  });
  renderVcLabelledList(slide, "值得关注", slidePlan.highlights || [], 6.85, contentY + 0.1, dealTheme.positive);
  renderVcLabelledList(slide, "需要验证", slidePlan.risks || [], 6.85, contentY + 2.47, dealTheme.warning);
  return slide;
}

function renderSources(presentation, slidePlan, plan, assets = {}) {
  const sourceTheme = VC_PRESENTATION_THEME.components.sources;
  const sources = (slidePlan.sources || []).slice(0, 6);
  const methodologyImagePath = !sources.length ? assets.sourcesImagePath : "";
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan, {
    backgroundImagePath: methodologyImagePath,
    backgroundContentMaskWidth: methodologyImagePath ? 8.2 : undefined,
    titleWidth: methodologyImagePath ? 6.15 : undefined
  });
  if (!sources.length) {
    slide.addText("口径与方法", {
      x: 0.82,
      y: contentY,
      w: 3.2,
      h: 0.42,
      fontFace: VC_PRESENTATION_THEME.fonts.heading,
      fontSize: 22,
      bold: true,
      color: sourceTheme.heading,
      margin: 0
    });
    renderVcNumberedInsights(slide, presentation, [
      "事件数、赛道与轮次均基于报告明示交易逐笔统计。",
      "披露总额沿用报告口径，不对未披露金额作推算。",
      "AI判断页须通过页内证据校验后才进入演示文稿。"
    ], {
      y: contentY + 0.72,
      h: 3.2,
      fontSize: 18,
      color: VC_PRESENTATION_THEME.colors.green,
      textWidth: methodologyImagePath ? 5.6 : undefined
    });
    return slide;
  }
  sources.forEach((source, index) => {
    const y = contentY - 0.1 + index * 0.78;
    slide.addText(source.code || `REF${index + 1}`, {
      x: 0.82,
      y,
      w: 1.05,
      h: 0.25,
      fontFace: VC_PRESENTATION_THEME.fonts.heading,
      fontSize: 12,
      bold: true,
      color: sourceTheme.code,
      margin: 0
    });
    slide.addText(source.title || "来源", {
      x: 1.95,
      y: y - 0.03,
      w: 9.7,
      h: 0.32,
      fontFace: VC_PRESENTATION_THEME.fonts.heading,
      fontSize: 16,
      bold: true,
      color: sourceTheme.title,
      margin: 0,
      fit: "shrink",
      hyperlink: source.url ? { url: source.url } : undefined
    });
    slide.addText(source.detail || "", {
      x: 1.95,
      y: y + 0.34,
      w: 9.7,
      h: 0.22,
      fontFace: VC_PRESENTATION_THEME.fonts.body,
      fontSize: 12,
      color: sourceTheme.detail,
      margin: 0,
      fit: "shrink"
    });
  });
  return slide;
}

module.exports = {
  coverDisplayTitle,
  createEntryPresentationVcRenderer,
  renderVcSlide,
  resolveCoverCadence
};
