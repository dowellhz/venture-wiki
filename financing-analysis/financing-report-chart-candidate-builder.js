"use strict";

const {
  buildFinancingTrendStatistics
} = require("../financing-trends/financing-trend-statistics.js");
const {
  resolveHealthcareCategoryLabel
} = require("./healthcare-financing-filter.js");
const {
  resolveAiFinancingLayerLabel
} = require("./financing-report-industry-resolver.js");

const MAX_CATEGORIES = 7;

function buildFinancingReportChartCandidates(events = [], options = {}) {
  const safeEvents = Array.isArray(events) ? events.filter(Boolean) : [];
  if (safeEvents.length < 2) return [];
  const statistics = buildFinancingTrendStatistics(safeEvents, {
    industryResolver: industryResolverForVariant(options.variant)
  });
  return [
    buildRegionCandidate(statistics),
    buildIndustryCandidate(statistics, options),
    buildRoundCandidate(statistics),
    buildAmountBandCandidate(statistics),
    buildDisclosureCandidate(statistics)
  ].filter(Boolean);
}

function buildRegionCandidate(statistics) {
  const rows = statistics.regionStats.filter((item) => item.region !== "UNKNOWN" && item.count > 0);
  return buildGroupedCandidate({
    id: "region-event-count",
    dimension: "region",
    title: "中国与海外融资事件分布",
    rows,
    label: (item) => item.label,
    value: (item) => item.count,
    takeaway: leadingTakeaway(rows, (item) => item.label, statistics.eventCount),
    priority: 92,
    sampleSize: statistics.eventCount
  });
}

function buildIndustryCandidate(statistics, options) {
  const rows = statistics.industryStats.filter((item) => item.count > 0).slice(0, MAX_CATEGORIES);
  const dimensionLabel = options.variant === "ai" ? "AI 技术与产品层" : (options.variant === "healthcare" ? "医疗细分赛道" : "行业");
  const displayLabel = (item) => industryDisplayLabel(item.industry, options.variant);
  return buildGroupedCandidate({
    id: "industry-event-count",
    dimension: "industry",
    title: `${dimensionLabel}融资事件分布`,
    rows,
    label: displayLabel,
    value: (item) => item.count,
    takeaway: leadingTakeaway(rows, displayLabel, statistics.eventCount),
    priority: options.variant === "ai" || options.variant === "healthcare" ? 96 : 88,
    sampleSize: statistics.eventCount
  });
}

function buildRoundCandidate(statistics) {
  const rows = statistics.roundStats.filter((item) => item.count > 0).slice(0, MAX_CATEGORIES);
  return buildGroupedCandidate({
    id: "round-event-count",
    dimension: "round",
    title: "融资轮次结构",
    rows,
    label: (item) => item.roundGroup,
    value: (item) => item.count,
    takeaway: leadingTakeaway(rows, (item) => item.roundGroup, statistics.eventCount),
    priority: 86,
    sampleSize: statistics.eventCount
  });
}

function buildAmountBandCandidate(statistics) {
  const rows = statistics.amountBandStats.filter((item) => item.count > 0);
  return buildGroupedCandidate({
    id: "amount-band-event-count",
    dimension: "amount_band",
    title: "融资金额区间分布",
    rows,
    label: (item) => item.label,
    value: (item) => item.count,
    takeaway: `金额区间按 ${statistics.eventCount} 起样本统计，未披露金额单列而非按零处理。`,
    priority: statistics.disclosedAmountRatio >= 0.4 ? 84 : 62,
    sampleSize: statistics.eventCount,
    caveats: statistics.disclosedAmountRatio < 0.4 ? ["金额披露率低于 40%，仅适合展示披露结构，不适合比较融资规模。"] : []
  });
}

function buildDisclosureCandidate(statistics) {
  const disclosed = statistics.disclosedAmountCount;
  const undisclosed = Math.max(0, statistics.eventCount - disclosed);
  const rows = [{ label: "已披露或可估算", count: disclosed }, { label: "未披露", count: undisclosed }]
    .filter((item) => item.count > 0);
  return buildGroupedCandidate({
    id: "amount-disclosure-count",
    dimension: "disclosure",
    title: "融资金额披露情况",
    rows,
    label: (item) => item.label,
    value: (item) => item.count,
    takeaway: `共 ${statistics.eventCount} 起样本，其中 ${disclosed} 起披露或可合理估算金额。`,
    priority: 72,
    sampleSize: statistics.eventCount
  });
}

function buildGroupedCandidate({ id, dimension, title, rows, label, value, takeaway, priority, sampleSize, caveats = [] }) {
  const categories = rows.map(label).map(cleanText).filter(Boolean);
  const values = rows.map(value).map(Number);
  if (categories.length < 2 || categories.length !== values.length || values.some((item) => !Number.isFinite(item))) return null;
  return {
    id,
    dimension,
    kind: "bar",
    title,
    takeaway,
    categories,
    unit: "起",
    series: [{ name: "融资事件数", values, rawValues: values.map((item) => `${item} 起`) }],
    evidence: {
      source: "structured_financing_events",
      sampleSize,
      formula: `count events grouped by ${dimension}`
    },
    caveats,
    priority
  };
}

function leadingTakeaway(rows, label, total) {
  const leading = [...rows].sort((a, b) => Number(b.count || 0) - Number(a.count || 0))[0];
  if (!leading) return "";
  const count = Number(leading.count || 0);
  const share = total > 0 ? Math.round((count / total) * 100) : 0;
  return `${label(leading)}以 ${count} 起居首，占本期样本 ${share}%。`;
}

function industryResolverForVariant(variant = "") {
  if (variant === "ai") return resolveAiFinancingLayerLabel;
  if (variant === "healthcare") return resolveHealthcareCategoryLabel;
  return undefined;
}

function industryDisplayLabel(value = "", variant = "") {
  const label = cleanText(value);
  if (variant !== "healthcare") return label;
  return label.replace(/^医疗健康\s*\/\s*/u, "") || label;
}

function cleanText(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

module.exports = { buildFinancingReportChartCandidates };
