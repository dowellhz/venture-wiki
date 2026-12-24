(function initWikiEntryContentChartView(global) {
  const chartModel = global.WikiEntryContentChartModel
    || (typeof require === "function" ? require("./entry-content-chart-model.js") : null);
  const WIDTH = 760;
  const HEIGHT = 310;
  const PLOT = { left: 68, right: 22, top: 24, bottom: 64 };

  function renderSectionCharts(title = "", formatted = null, deps = {}) {
    const charts = chartModel?.buildSectionCharts?.(title, formatted) || [];
    if (!charts.length) return "";
    const escapeHtml = deps.escapeHtml || escape;
    return renderCharts(charts, escapeHtml, {
      ariaLabel: `${title || "结构化数据"}图表`,
      note: "图表由下方结构化表格自动派生；精确值、口径与备注以表格为准。",
      className: ""
    });
  }

  function renderFinancingGrowthCharts(financingGrowth = null, deps = {}) {
    const charts = Array.isArray(financingGrowth?.charts)
      ? financingGrowth.charts.filter(isRenderableChart).slice(0, 2)
      : [];
    if (!charts.length) return "";
    const escapeHtml = deps.escapeHtml || escape;
    return renderCharts(charts, escapeHtml, {
      ariaLabel: financingGrowth.period === "weekly" ? "周度融资增长图表" : "月度融资增长图表",
      note: "金额仅统计已披露或可合理估算的样本；未披露金额按缺失值处理，不计为零。",
      className: "financing-growth-charts"
    });
  }

  function renderFinancingReportCharts(reportCharts = null, deps = {}) {
    const charts = Array.isArray(reportCharts?.charts)
      ? reportCharts.charts.filter(isRenderableChart).slice(0, 2)
      : [];
    if (!charts.length) return "";
    const escapeHtml = deps.escapeHtml || escape;
    const usedAi = ["ai", "hybrid"].includes(reportCharts?.selectionMode) || reportCharts?.status === "generated";
    return renderCharts(charts, escapeHtml, {
      ariaLabel: usedAi ? "AI 选取的融资结构图表" : "系统选取的融资结构图表",
      note: usedAi
        ? "AI 仅从系统结构化候选中选图；图中数值由已核验融资事件确定性统计生成。"
        : "图表规划模型不可用时，系统按结构化质量评分自动选图；图中数值由已核验融资事件确定性统计生成。",
      className: "financing-report-charts"
    });
  }

  function renderCharts(charts, escapeHtml, { ariaLabel, note, className }) {
    return `<div class="entry-content-charts${className ? ` ${className}` : ""}" aria-label="${escapeHtml(ariaLabel)}">
      ${charts.map((chart) => renderChart(chart, escapeHtml)).join("")}
      <p class="entry-content-chart-note">${escapeHtml(note)}</p>
    </div>`;
  }

  function renderChart(chart, escapeHtml) {
    const legend = (chart.series || []).map((series, index) => `
      <span class="entry-content-chart-legend-item series-${index}">
        <i aria-hidden="true"></i>${escapeHtml(series.name || `系列 ${index + 1}`)}
      </span>
    `).join("");
    const svg = chart.kind === "bar"
      ? renderBarChart(chart, escapeHtml)
      : renderLineChart(chart, escapeHtml);
    return `<figure class="entry-content-chart" data-chart-kind="${escapeHtml(chart.kind)}">
      <figcaption>
        <strong>${escapeHtml(chart.title || "数据图表")}</strong>
        ${chart.unit ? `<span>单位：${escapeHtml(chart.unit)}</span>` : ""}
      </figcaption>
      ${chart.takeaway ? `<p class="entry-content-chart-takeaway">${escapeHtml(chart.takeaway)}</p>` : ""}
      <div class="entry-content-chart-legend" aria-hidden="true">${legend}</div>
      <div class="entry-content-chart-canvas">${svg}</div>
    </figure>`;
  }

  function renderLineChart(chart, escapeHtml) {
    const geometry = chartGeometry(chart);
    const seriesSvg = (chart.series || []).map((series, seriesIndex) => {
      const points = geometry.categories.map((_category, index) => pointFor(
        index,
        series.values?.[index],
        geometry
      ));
      const lines = points.slice(1).map((point, index) => {
        const previous = points[index];
        if (!point || !previous) return "";
        return `<line class="entry-chart-series series-${seriesIndex}" x1="${round(previous.x)}" y1="${round(previous.y)}" x2="${round(point.x)}" y2="${round(point.y)}" />`;
      }).join("");
      const dots = points.map((point, index) => {
        if (!point) return "";
        const tooltip = tooltipText(chart, series, index);
        return `<circle class="entry-chart-point series-${seriesIndex}" cx="${round(point.x)}" cy="${round(point.y)}" r="4"><title>${escapeHtml(tooltip)}</title></circle>`;
      }).join("");
      return `${lines}${dots}`;
    }).join("");
    return svgFrame(chart, geometry, seriesSvg, escapeHtml);
  }

  function renderBarChart(chart, escapeHtml) {
    const geometry = chartGeometry(chart);
    const seriesCount = Math.max(1, chart.series?.length || 0);
    const categoryWidth = geometry.plotWidth / Math.max(1, geometry.categories.length);
    const groupWidth = Math.min(categoryWidth * 0.72, 58);
    const barGap = 3;
    const barWidth = Math.max(5, groupWidth / seriesCount - barGap);
    const usedGroupWidth = seriesCount * barWidth + (seriesCount - 1) * barGap;
    const zeroY = yFor(0, geometry);
    const bars = (chart.series || []).map((series, seriesIndex) => (
      geometry.categories.map((_category, index) => {
        const value = series.values?.[index];
        if (!Number.isFinite(value)) return "";
        const center = categoryCenter(index, geometry);
        const x = center - usedGroupWidth / 2 + seriesIndex * (barWidth + barGap);
        const valueY = yFor(value, geometry);
        const y = Math.min(zeroY, valueY);
        const height = Math.max(1, Math.abs(zeroY - valueY));
        return `<rect class="entry-chart-bar series-${seriesIndex}" x="${round(x)}" y="${round(y)}" width="${round(barWidth)}" height="${round(height)}" rx="2"><title>${escapeHtml(tooltipText(chart, series, index))}</title></rect>`;
      }).join("")
    )).join("");
    return svgFrame(chart, geometry, bars, escapeHtml);
  }

  function svgFrame(chart, geometry, marks, escapeHtml) {
    const grid = geometry.ticks.map((tick) => {
      const y = yFor(tick, geometry);
      return `<g class="entry-chart-grid"><line x1="${PLOT.left}" y1="${round(y)}" x2="${WIDTH - PLOT.right}" y2="${round(y)}"/><text x="${PLOT.left - 10}" y="${round(y + 4)}" text-anchor="end">${escapeHtml(formatTick(tick))}</text></g>`;
    }).join("");
    const labels = geometry.categories.map((category, index) => {
      const x = chart.kind === "bar" ? categoryCenter(index, geometry) : xFor(index, geometry);
      return `<text class="entry-chart-x-label" x="${round(x)}" y="${HEIGHT - 26}" text-anchor="middle">${escapeHtml(shortAxisLabel(category))}</text>`;
    }).join("");
    const zeroLine = geometry.min < 0 && geometry.max > 0
      ? `<line class="entry-chart-zero" x1="${PLOT.left}" y1="${round(yFor(0, geometry))}" x2="${WIDTH - PLOT.right}" y2="${round(yFor(0, geometry))}"/>`
      : "";
    const aria = chartAriaLabel(chart);
    return `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeHtml(aria)}" preserveAspectRatio="xMidYMid meet">
      ${grid}${zeroLine}${marks}${labels}
    </svg>`;
  }

  function chartGeometry(chart) {
    const categories = (chart.categories || []).slice(0, 12);
    const values = (chart.series || []).flatMap((series) => (series.values || []).filter(Number.isFinite));
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (min === max) max = min + 1;
    const padding = (max - min) * 0.08;
    if (min < 0) min -= padding;
    max += padding;
    return {
      categories,
      min,
      max,
      ticks: buildTicks(min, max, 5),
      plotWidth: WIDTH - PLOT.left - PLOT.right,
      plotHeight: HEIGHT - PLOT.top - PLOT.bottom
    };
  }

  function pointFor(index, value, geometry) {
    if (!Number.isFinite(value)) return null;
    return { x: xFor(index, geometry), y: yFor(value, geometry) };
  }

  function xFor(index, geometry) {
    if (geometry.categories.length <= 1) return PLOT.left + geometry.plotWidth / 2;
    return PLOT.left + (geometry.plotWidth * index) / (geometry.categories.length - 1);
  }

  function categoryCenter(index, geometry) {
    return PLOT.left + (geometry.plotWidth * (index + 0.5)) / geometry.categories.length;
  }

  function yFor(value, geometry) {
    const ratio = (Number(value) - geometry.min) / (geometry.max - geometry.min);
    return PLOT.top + geometry.plotHeight * (1 - ratio);
  }

  function buildTicks(min, max, count) {
    const step = niceStep((max - min) / Math.max(1, count - 1));
    const start = Math.ceil(min / step) * step;
    const ticks = [];
    for (let value = start; value <= max + step * 0.001 && ticks.length < count + 2; value += step) {
      ticks.push(normalizeZero(value));
    }
    if (!ticks.length) return [min, max];
    return ticks;
  }

  function niceStep(value) {
    if (!Number.isFinite(value) || value <= 0) return 1;
    const power = 10 ** Math.floor(Math.log10(value));
    const fraction = value / power;
    const nice = fraction <= 1 ? 1 : (fraction <= 2 ? 2 : (fraction <= 5 ? 5 : 10));
    return nice * power;
  }

  function tooltipText(chart, series, index) {
    const category = chart.categories?.[index] || "";
    const raw = series.rawValues?.[index];
    const value = raw || formatTick(series.values?.[index]);
    return [category, series.name, value, raw ? "" : chart.unit].filter(Boolean).join(" · ");
  }

  function chartAriaLabel(chart) {
    const series = (chart.series || []).map((item) => item.name).filter(Boolean).join("、");
    return `${chart.title || "数据图表"}，${chart.kind === "bar" ? "柱状图" : "折线图"}${series ? `，包含${series}` : ""}${chart.unit ? `，单位${chart.unit}` : ""}`;
  }

  function formatTick(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "-";
    const absolute = Math.abs(number);
    if (absolute >= 1000) return number.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
    if (absolute >= 10) return number.toLocaleString("zh-CN", { maximumFractionDigits: 1 });
    return number.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  }

  function shortAxisLabel(value) {
    const text = String(value || "");
    return text.length > 12 ? `${text.slice(0, 11)}…` : text;
  }

  function isRenderableChart(chart) {
    if (!chart || !["line", "bar"].includes(chart.kind)) return false;
    const categories = Array.isArray(chart.categories) ? chart.categories : [];
    const series = Array.isArray(chart.series) ? chart.series : [];
    return categories.length >= 2 && categories.length <= 12 && series.some((item) => (
      Array.isArray(item?.values)
      && item.values.length === categories.length
      && item.values.some(Number.isFinite)
    ));
  }

  function normalizeZero(value) {
    return Math.abs(value) < 1e-10 ? 0 : value;
  }

  function round(value) {
    return Number(value).toFixed(2).replace(/\.00$/, "");
  }

  function escape(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const api = { renderFinancingGrowthCharts, renderFinancingReportCharts, renderSectionCharts };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryContentChartView = api;
})(typeof window !== "undefined" ? window : globalThis);
