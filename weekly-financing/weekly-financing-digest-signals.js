"use strict";

const { parseFinancingAmountCny } = require("./weekly-financing-data-service.js");
const { getWeeklyFinancingVariant } = require("./weekly-financing-variant-registry.js");

function buildTrendSnapshot(events = [], {
  variant = "compare",
  region = "all",
  from = "",
  to = "",
  topIndustries = [],
  investorActivity = [],
  earlyStageEvents = []
} = {}) {
  const disclosedAmountCny = events.reduce((sum, event) => sum + parseFinancingAmountCny(event.financingAmount), 0);
  const disclosedCount = events.filter((event) => parseFinancingAmountCny(event.financingAmount) > 0).length;
  const cnCount = events.filter((event) => event.region === "CN").length;
  const overseasCount = events.filter((event) => event.region === "OVERSEAS").length;
  const roundDistribution = countBy(events, (event) => normalizeRoundGroup(event.financingRound));
  return {
    period: "weekly",
    variant,
    region,
    from,
    to,
    totalEvents: events.length,
    cnEvents: cnCount,
    overseasEvents: overseasCount,
    disclosedCount,
    disclosedAmountCny,
    earlyStageCount: earlyStageEvents.length,
    topIndustries: topIndustries.map((item) => ({ name: item.name, count: item.count })),
    topInvestors: investorActivity.slice(0, 5).map((item) => ({ name: item.name, count: item.count })),
    roundDistribution,
    summary: buildTrendSnapshotSummary({
      events,
      variant,
      region,
      disclosedAmountCny,
      disclosedCount,
      earlyStageCount: earlyStageEvents.length,
      topIndustries,
      investorActivity
    })
  };
}

function buildTrendSnapshotSummary({
  events = [],
  variant = "compare",
  disclosedAmountCny = 0,
  disclosedCount = 0,
  earlyStageCount = 0,
  topIndustries = [],
  investorActivity = []
} = {}) {
  const scope = describeDigestScope({ variant, events });
  const industryText = topIndustries.slice(0, 3).map((item) => item.name).join("、") || "未形成集中行业";
  const investorText = investorActivity.slice(0, 3).map((item) => item.name).join("、") || "暂无高频投资机构";
  return `${scope}本周共 ${events.length} 起事件，${disclosedCount} 起披露金额，披露总额${disclosedAmountCny > 0 ? `约${formatCnyAmount(disclosedAmountCny)}` : "有限"}；早期融资 ${earlyStageCount} 起，热点方向为 ${industryText}，活跃投资机构包括 ${investorText}。`;
}

function buildSignalAlerts(events = [], {
  variant = "compare",
  topIndustries = [],
  investorActivity = [],
  earlyStageThemes = [],
  limit = 8
} = {}) {
  const alerts = [];
  const scope = describeDigestScope({ variant, events });
  const topIndustry = topIndustries[0];
  if (topIndustry?.count >= 2) {
    alerts.push({
      type: "industry_cluster",
      level: topIndustry.count >= 4 ? "high" : "medium",
      title: `${topIndustry.name} 出现集中融资`,
      detail: `${scope}本周 ${topIndustry.name} 方向出现 ${topIndustry.count} 起融资，可能是短期资金集中信号。`
    });
  }
  const activeInvestor = investorActivity.find((item) => item.count >= 2);
  if (activeInvestor) {
    alerts.push({
      type: "active_investor",
      level: activeInvestor.count >= 3 ? "high" : "medium",
      title: `${activeInvestor.name} 连续出手`,
      detail: `${activeInvestor.name} 本周参与 ${activeInvestor.count} 起融资，覆盖 ${activeInvestor.industries.join("、") || "多个方向"}。`
    });
  }
  const earlyTheme = earlyStageThemes.find((item) => item.count >= 2);
  if (earlyTheme) {
    alerts.push({
      type: "early_stage_theme",
      level: "medium",
      title: `${earlyTheme.name} 早期项目增多`,
      detail: `${earlyTheme.name} 本周出现 ${earlyTheme.count} 起 Seed/A 轮相关融资，适合继续跟踪创业动向。`
    });
  }
  const undisclosedCount = events.filter((event) => !parseFinancingAmountCny(event.financingAmount)).length;
  if (events.length && undisclosedCount / events.length >= 0.5) {
    alerts.push({
      type: "data_quality",
      level: "medium",
      title: "金额披露不足",
      detail: `本周 ${undisclosedCount}/${events.length} 起事件缺少明确金额，Top 融资排序需要结合来源继续核验。`
    });
  }
  return alerts.slice(0, Math.max(1, Number(limit) || 8));
}

function describeDigestScope({ variant = "compare", events = [] } = {}) {
  if (variant === "overseas") return "海外";
  if (variant === "cn") return "中国";
  if (variant === "healthcare") {
    const regions = new Set(events.map((event) => event.region).filter(Boolean));
    if (regions.has("CN") && regions.has("OVERSEAS")) return "国内与海外医疗健康";
    if (regions.has("CN")) return "中国医疗健康";
    if (regions.has("OVERSEAS")) return "海外医疗健康";
    return "医疗健康";
  }
  if (variant === "ai") {
    const regions = new Set(events.map((event) => event.region).filter(Boolean));
    if (regions.has("CN") && regions.has("OVERSEAS")) return "国内与海外 AI";
    if (regions.has("CN")) return "中国 AI";
    if (regions.has("OVERSEAS")) return "海外 AI";
    return "AI";
  }
  return "国内与海外";
}

function countBy(items = [], keyFn = () => "") {
  return items.reduce((result, item) => {
    const key = String(keyFn(item) || "未分类").trim() || "未分类";
    result[key] = (result[key] || 0) + 1;
    return result;
  }, {});
}

function normalizeRoundGroup(round = "") {
  const text = String(round || "").trim();
  if (!text) return "未披露";
  if (/seed|种子|種子/i.test(text)) return "Seed";
  if (/angel|天使/i.test(text)) return "天使轮";
  if (/pre-?a/i.test(text)) return "Pre-A";
  if (/series\s*a|A轮|A\+轮|A 轮/i.test(text)) return "A轮";
  if (/series\s*b|B轮|B\+轮|B 轮/i.test(text)) return "B轮";
  if (/series\s*c|C轮|C\+轮|C 轮/i.test(text)) return "C轮及以后";
  if (/战略|strategic/i.test(text)) return "战略融资";
  return text.length > 16 ? text.slice(0, 16) : text;
}

function describeRegions(events = []) {
  const regions = new Set(events.map((event) => event.region).filter(Boolean));
  if (regions.has("CN") && regions.has("OVERSEAS")) return "国内与海外";
  if (regions.has("OVERSEAS")) return "海外";
  if (regions.has("CN")) return "中国";
  return "相关市场";
}

function formatCnyAmount(value = 0) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return "未披露";
  if (amount >= 100_000_000) return `${trimNumber(amount / 100_000_000)}亿元`;
  if (amount >= 10_000) return `${trimNumber(amount / 10_000)}万元`;
  return `${Math.round(amount)}元`;
}

function trimNumber(value = 0) {
  return Number(value).toFixed(2).replace(/\.?0+$/u, "");
}

function buildDigestTitle(topIndustries = [], { variant = "compare", from = "", to = "" } = {}) {
  const definition = getWeeklyFinancingVariant(variant);
  const names = topIndustries.slice(0, 3).map((item) => item.name).filter((name) => name && name !== "未分类");
  const fallback = definition.fallbackTitle;
  const suffix = names.length ? `${names.join("、")}继续活跃` : fallback;
  const reportDate = formatWeeklyFinancingTitleDate(to || from);
  const base = definition.digestTitle;
  return [base, reportDate, suffix].filter(Boolean).join("｜");
}

function buildWeeklyFinancingEntryTitle(variant = "compare", { from = "", to = "" } = {}) {
  const reportDate = formatWeeklyFinancingTitleDate(to || from);
  const base = variant === "weekly" ? "投融资周报" : getWeeklyFinancingVariant(variant).entryTitle;
  return [base, reportDate].filter(Boolean).join("｜");
}

function formatWeeklyFinancingTitleDate(value = "") {
  const parts = parseDateParts(value);
  return parts ? `${parts.year}-${parts.month}-${parts.day}` : String(value || "").trim();
}

function parseDateParts(value = "") {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/u);
  if (!match) return null;
  return {
    year: match[1],
    month: match[2],
    day: match[3]
  };
}

module.exports = {
  buildDigestTitle,
  buildSignalAlerts,
  buildWeeklyFinancingEntryTitle,
  buildTrendSnapshot,
  describeRegions,
  formatWeeklyFinancingTitleDate,
  formatCnyAmount,
  normalizeRoundGroup
};
