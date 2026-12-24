"use strict";

const CATEGORY_HEADERS = new Set(["行业", "轮次", "金额区间"]);
const EVENT_COUNT_HEADERS = new Set(["事件数", "中国事件数", "海外事件数"]);
const MAX_CHART_CATEGORIES = 10;

function buildChartSlide({ title = "", headers = [], rows = [] } = {}) {
  const normalizedHeaders = headers.map(cleanCell);
  const categoryHeader = normalizedHeaders[0];
  if (!CATEGORY_HEADERS.has(categoryHeader)) return null;
  if (!Array.isArray(rows) || rows.length < 3 || rows.length > MAX_CHART_CATEGORIES) return null;
  const seriesIndexes = normalizedHeaders
    .map((header, index) => ({ header, index }))
    .filter(({ header, index }) => index > 0 && EVENT_COUNT_HEADERS.has(header));
  if (!seriesIndexes.length || seriesIndexes.length > 2) return null;

  const categories = rows.map((row) => cleanCell(row?.[0]));
  if (categories.some((category) => !category)) return null;
  const series = seriesIndexes.map(({ header, index }) => ({
    name: header,
    labels: categories,
    values: rows.map((row) => parseCount(row?.[index]))
  }));
  if (series.some((item) => item.values.some((value) => value === null))) return null;
  return {
    kind: "chart",
    title: chartTitle(title, normalizedHeaders),
    chartType: chooseChartType(categoryHeader, categories.length, series.length),
    categoryTitle: categoryHeader,
    valueTitle: "事件数",
    series
  };
}

function chooseChartType(categoryHeader, categoryCount, seriesCount) {
  if (seriesCount > 1) return "bar";
  if (categoryHeader === "行业" && categoryCount <= 6) return "doughnut";
  if (categoryHeader === "金额区间") return "column";
  return "bar";
}

function chartTitle(title, headers) {
  const scopeHeader = headers.find((header) => /^占(?:中国|海外)样本比$/u.test(header));
  const scope = scopeHeader?.match(/^占(中国|海外)样本比$/u)?.[1] || "";
  return scope ? `${title} · ${scope}` : title;
}

function parseCount(value) {
  const normalized = cleanCell(value).replaceAll(",", "").replace(/起$/u, "");
  if (!/^\d+(?:\.\d+)?$/u.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function cleanCell(value) {
  return String(value || "").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
}

module.exports = {
  MAX_CHART_CATEGORIES,
  buildChartSlide,
  chooseChartType,
  parseCount
};
