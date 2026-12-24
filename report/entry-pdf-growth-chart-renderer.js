"use strict";

const { withPdfFont } = require("./entry-pdf-fonts.js");
const { ensureSpace, contentWidth } = require("./pdf-core/pdf-pagination-policy.js");
const { PDF_THEME } = require("./pdf-core/pdf-theme.js");

const CHART_HEIGHT = 238;
const PLOT = Object.freeze({ left: 42, right: 12, top: 62, bottom: 42 });
const SERIES_COLORS = Object.freeze(["#1769aa", "#00a88f", "#9b6de3"]);

function renderFinancingGrowthCharts(doc, financingGrowth = null) {
  renderChartCollection(doc, financingGrowth, "金额仅统计已披露或可合理估算的样本；未披露金额按缺失值处理，不计为零。");
}

function renderFinancingReportCharts(doc, reportCharts = null) {
  const usedAi = ["ai", "hybrid"].includes(reportCharts?.selectionMode) || reportCharts?.status === "generated";
  renderChartCollection(doc, reportCharts, usedAi
    ? "AI 仅从系统结构化候选中选图；图中数值由已核验融资事件确定性统计生成。"
    : "图表规划模型不可用时，系统按结构化质量评分自动选图；图中数值由已核验融资事件确定性统计生成。");
}

function renderChartCollection(doc, collection, note) {
  const charts = normalizeCharts(collection?.charts);
  if (!charts.length) return;
  charts.forEach((chart) => renderGrowthChart(doc, chart));
  withPdfFont(doc, { role: "body" }, () => {
    doc.fontSize(8.2).fillColor(PDF_THEME.colors.muted).text(
      note,
      doc.page.margins.left,
      doc.y,
      { width: contentWidth(doc), lineGap: 3 }
    );
  });
  doc.moveDown(0.7);
}

function renderGrowthChart(doc, chart) {
  ensureSpace(doc, CHART_HEIGHT + 18);
  const x = doc.page.margins.left;
  const y = doc.y;
  const width = contentWidth(doc);
  drawChartFrame(doc, x, y, width, CHART_HEIGHT);
  drawChartHeader(doc, chart, x, y, width);
  const geometry = chartGeometry(chart, x, y, width, CHART_HEIGHT);
  drawGrid(doc, chart, geometry);
  if (chart.kind === "bar") drawBars(doc, chart, geometry);
  else drawLines(doc, chart, geometry);
  drawCategoryLabels(doc, chart, geometry);
  doc.x = doc.page.margins.left;
  doc.y = y + CHART_HEIGHT + 12;
}

function drawChartFrame(doc, x, y, width, height) {
  doc.save()
    .roundedRect(x, y, width, height, 4)
    .fillAndStroke("#fbfcfe", PDF_THEME.colors.border)
    .restore();
}

function drawChartHeader(doc, chart, x, y, width) {
  withPdfFont(doc, { role: "sans", bold: true }, () => {
    doc.fontSize(10.8).fillColor(PDF_THEME.colors.heading).text(chart.title, x + 14, y + 12, {
      width: width - 112,
      lineBreak: false,
      ellipsis: true
    });
  });
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(8.2).fillColor(PDF_THEME.colors.muted).text(
      chart.unit ? `单位：${chart.unit}` : "",
      x + width - 94,
      y + 14,
      { width: 80, align: "right", lineBreak: false }
    );
  });
  if (!chart.takeaway) return;
  withPdfFont(doc, { role: "body" }, () => {
    doc.fontSize(8.6).fillColor("#40516b").text(chart.takeaway, x + 14, y + 34, {
      width: width - 28,
      lineBreak: false,
      ellipsis: true
    });
  });
}

function chartGeometry(chart, x, y, width, height) {
  const values = chart.series.flatMap((series) => series.values.filter(Number.isFinite));
  let minimum = Math.min(0, ...values);
  let maximum = Math.max(0, ...values);
  if (minimum === maximum) maximum = minimum + 1;
  const padding = Math.max(0.1, (maximum - minimum) * 0.08);
  if (minimum < 0) minimum -= padding;
  maximum += padding;
  return {
    x: x + PLOT.left,
    y: y + PLOT.top,
    width: width - PLOT.left - PLOT.right,
    height: height - PLOT.top - PLOT.bottom,
    minimum,
    maximum,
    ticks: buildTicks(minimum, maximum, 4),
    categoryCount: chart.categories.length
  };
}

function drawGrid(doc, chart, geometry) {
  for (const tick of geometry.ticks) {
    const y = yFor(tick, geometry);
    doc.save()
      .strokeColor("#d8e1ef")
      .lineWidth(0.5)
      .moveTo(geometry.x, y)
      .lineTo(geometry.x + geometry.width, y)
      .stroke()
      .restore();
    withPdfFont(doc, { role: "sans" }, () => {
      doc.fontSize(7.2).fillColor(PDF_THEME.colors.muted).text(formatNumber(tick), geometry.x - 38, y - 4, {
        width: 32,
        align: "right",
        lineBreak: false
      });
    });
  }
  if (geometry.minimum < 0 && geometry.maximum > 0) {
    const zeroY = yFor(0, geometry);
    doc.save().strokeColor("#667085").lineWidth(0.8)
      .moveTo(geometry.x, zeroY).lineTo(geometry.x + geometry.width, zeroY).stroke().restore();
  }
  drawLegend(doc, chart, geometry);
}

function drawLegend(doc, chart, geometry) {
  let cursor = geometry.x;
  chart.series.forEach((series, index) => {
    const color = SERIES_COLORS[index % SERIES_COLORS.length];
    doc.save().fillColor(color).circle(cursor + 3, geometry.y - 10, 3).fill().restore();
    withPdfFont(doc, { role: "sans" }, () => {
      doc.fontSize(7.4).fillColor(PDF_THEME.colors.muted).text(series.name, cursor + 10, geometry.y - 14, {
        width: 100,
        lineBreak: false,
        ellipsis: true
      });
    });
    cursor += 112;
  });
}

function drawLines(doc, chart, geometry) {
  chart.series.forEach((series, seriesIndex) => {
    const color = SERIES_COLORS[seriesIndex % SERIES_COLORS.length];
    let previous = null;
    series.values.forEach((value, index) => {
      if (!Number.isFinite(value)) {
        previous = null;
        return;
      }
      const point = { x: xFor(index, geometry), y: yFor(value, geometry) };
      if (previous) {
        doc.save().strokeColor(color).lineWidth(1.8)
          .moveTo(previous.x, previous.y).lineTo(point.x, point.y).stroke().restore();
      }
      doc.save().fillColor(color).circle(point.x, point.y, 2.6).fill().restore();
      previous = point;
    });
  });
}

function drawBars(doc, chart, geometry) {
  const seriesCount = chart.series.length;
  const categoryWidth = geometry.width / Math.max(1, geometry.categoryCount);
  const groupWidth = Math.min(categoryWidth * 0.72, 34);
  const barGap = 2;
  const barWidth = Math.max(3, groupWidth / seriesCount - barGap);
  const usedGroupWidth = seriesCount * barWidth + (seriesCount - 1) * barGap;
  const zeroY = yFor(0, geometry);
  chart.series.forEach((series, seriesIndex) => {
    const color = SERIES_COLORS[seriesIndex % SERIES_COLORS.length];
    series.values.forEach((value, index) => {
      if (!Number.isFinite(value)) return;
      const center = categoryCenter(index, geometry);
      const valueY = yFor(value, geometry);
      const x = center - usedGroupWidth / 2 + seriesIndex * (barWidth + barGap);
      const y = Math.min(zeroY, valueY);
      const height = Math.max(1, Math.abs(zeroY - valueY));
      doc.save().fillColor(color).roundedRect(x, y, barWidth, height, 1).fill().restore();
    });
  });
}

function drawCategoryLabels(doc, chart, geometry) {
  chart.categories.forEach((label, index) => {
    const center = categoryLabelX(chart.kind, index, geometry);
    withPdfFont(doc, { role: "sans" }, () => {
      doc.fontSize(6.7).fillColor(PDF_THEME.colors.muted).text(label, center - 22, geometry.y + geometry.height + 8, {
        width: 44,
        align: "center",
        lineBreak: false,
        ellipsis: true
      });
    });
  });
}

function categoryLabelX(kind, index, geometry) {
  return kind === "bar" ? categoryCenter(index, geometry) : xFor(index, geometry);
}

function normalizeCharts(charts) {
  return (Array.isArray(charts) ? charts : []).map((chart) => {
    const categories = (Array.isArray(chart?.categories) ? chart.categories : []).map(cleanText).slice(0, 12);
    const series = (Array.isArray(chart?.series) ? chart.series : []).map((item) => ({
      name: cleanText(item?.name || "数据"),
      values: (Array.isArray(item?.values) ? item.values : []).slice(0, categories.length).map((value) => (
        Number.isFinite(value) ? Number(value) : null
      ))
    })).filter((item) => item.values.length === categories.length && item.values.some(Number.isFinite));
    return {
      kind: chart?.kind === "bar" ? "bar" : "line",
      title: cleanText(chart?.title || "融资趋势"),
      takeaway: cleanText(chart?.takeaway || ""),
      unit: cleanText(chart?.unit || ""),
      categories,
      series
    };
  }).filter((chart) => chart.categories.length >= 2 && chart.series.length).slice(0, 2);
}

function xFor(index, geometry) {
  if (geometry.categoryCount <= 1) return geometry.x + geometry.width / 2;
  return geometry.x + (geometry.width * index) / (geometry.categoryCount - 1);
}

function categoryCenter(index, geometry) {
  return geometry.x + geometry.width * (index + 0.5) / geometry.categoryCount;
}

function yFor(value, geometry) {
  const ratio = (Number(value) - geometry.minimum) / (geometry.maximum - geometry.minimum);
  return geometry.y + geometry.height * (1 - ratio);
}

function buildTicks(minimum, maximum, count) {
  const step = niceStep((maximum - minimum) / Math.max(1, count - 1));
  const start = Math.ceil(minimum / step) * step;
  const ticks = [];
  for (let value = start; value <= maximum + step * 0.001 && ticks.length < count + 2; value += step) {
    ticks.push(Math.abs(value) < 1e-10 ? 0 : value);
  }
  return ticks.length ? ticks : [minimum, maximum];
}

function niceStep(value) {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const fraction = value / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
}

function formatNumber(value) {
  return Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 1 });
}

function cleanText(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

module.exports = {
  renderFinancingGrowthCharts,
  renderFinancingReportCharts,
  __private: { categoryLabelX }
};
