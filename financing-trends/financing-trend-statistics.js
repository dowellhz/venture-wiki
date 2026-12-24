"use strict";

const { parseFinancingAmountCny } = require("../weekly-financing/currency-parser.js");
const {
  normalizeFinancingIndustry: normalizeIndustry
} = require("../shared-company/financing-industry-normalizer.js");

function buildFinancingTrendStatistics(events = [], options = {}) {
  const normalizedEvents = (Array.isArray(events) ? events : []).filter(Boolean).map((event) => ({
    ...event,
    statisticsIndustry: resolveStatisticsIndustry(event, options),
    normalizedAmountCny: Math.round(parseFinancingAmountCny(event.financingAmount))
  }));
  const sortedByAmount = [...normalizedEvents].sort(compareByAmountThenDate);
  const sortedByDate = [...normalizedEvents].sort(compareByDateThenAmount);
  const amountEvents = normalizedEvents.filter((event) => event.normalizedAmountCny > 0);
  const totalDisclosedAmountCny = amountEvents.reduce((sum, event) => sum + event.normalizedAmountCny, 0);
  return {
    eventCount: normalizedEvents.length,
    disclosedAmountCount: amountEvents.length,
    disclosedAmountRatio: normalizedEvents.length ? amountEvents.length / normalizedEvents.length : 0,
    totalDisclosedAmountCny,
    monthlyStats: buildMonthlyStats(normalizedEvents),
    industryStats: buildIndustryStats(normalizedEvents).slice(0, Number(options.industryLimit || 20) || 20),
    roundStats: buildRoundStats(normalizedEvents),
    investorStats: buildInvestorStats(normalizedEvents).slice(0, Number(options.investorLimit || 30) || 30),
    amountBandStats: buildAmountBandStats(normalizedEvents),
    regionStats: buildRegionStats(normalizedEvents),
    industryRoundMatrix: buildIndustryRoundMatrix(normalizedEvents).slice(0, Number(options.industryMatrixLimit || 10) || 10),
    capitalConcentration: buildCapitalConcentration(amountEvents, totalDisclosedAmountCny),
    topAmountEvents: sortedByAmount.filter((event) => event.normalizedAmountCny > 0)
      .slice(0, Number(options.topAmountLimit || 30) || 30),
    earlyStageEvents: sortedByAmount.filter((event) => isEarlyStageRound(event.financingRound))
      .slice(0, Number(options.earlyStageLimit || 30) || 30),
    recentEvents: sortedByDate.slice(0, Number(options.recentLimit || 60) || 60),
    allEvents: sortedByDate
  };
}

function buildMonthlyStats(events = []) {
  const groups = groupBy(events, (event) => String(
    event.financingDate || event.createdAt || event.updatedAt || "unknown"
  ).slice(0, 7) || "unknown");
  return Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, items]) => ({
      month,
      count: items.length,
      disclosedCount: disclosedEvents(items).length,
      totalCny: totalAmount(items),
      topIndustries: topGroupedValues(items, industryName, 5),
      topCompanies: topCompanies(items, 5)
    }));
}

function buildIndustryStats(events = []) {
  return Array.from(groupBy(events, industryName).entries())
    .map(([industry, items]) => ({
      industry,
      count: items.length,
      disclosedCount: disclosedEvents(items).length,
      totalCny: totalAmount(items),
      topCompanies: topCompanies(items, 8)
    }))
    .sort((a, b) => b.count - a.count || b.totalCny - a.totalCny || a.industry.localeCompare(b.industry));
}

function buildRoundStats(events = []) {
  return Array.from(groupBy(events, (event) => normalizeRoundGroup(event.financingRound)).entries())
    .map(([roundGroup, items]) => ({
      roundGroup,
      count: items.length,
      disclosedCount: disclosedEvents(items).length,
      totalCny: totalAmount(items),
      topCompanies: topCompanies(items, 8)
    }))
    .sort((a, b) => roundGroupOrder(a.roundGroup) - roundGroupOrder(b.roundGroup) || b.count - a.count);
}

function buildInvestorStats(events = []) {
  const groups = new Map();
  for (const event of events) {
    for (const investor of normalizeInvestors(event.investors)) {
      if (!groups.has(investor)) groups.set(investor, []);
      groups.get(investor).push(event);
    }
  }
  return Array.from(groups.entries())
    .map(([investor, items]) => ({
      investor,
      eventCount: items.length,
      disclosedCount: disclosedEvents(items).length,
      involvedAmountCny: totalAmount(items),
      companies: topCompanies(items, 8)
    }))
    .sort((a, b) => b.eventCount - a.eventCount || b.involvedAmountCny - a.involvedAmountCny || a.investor.localeCompare(b.investor));
}

function buildAmountBandStats(events = []) {
  const bands = [
    { key: "undisclosed", label: "未披露或不可估算", matches: (amount) => amount <= 0 },
    { key: "under_10m", label: "1000万元以下", matches: (amount) => amount > 0 && amount < 10_000_000 },
    { key: "10m_to_100m", label: "1000万至1亿元", matches: (amount) => amount >= 10_000_000 && amount < 100_000_000 },
    { key: "100m_to_1b", label: "1亿至10亿元", matches: (amount) => amount >= 100_000_000 && amount < 1_000_000_000 },
    { key: "over_1b", label: "10亿元以上", matches: (amount) => amount >= 1_000_000_000 }
  ];
  return bands.map((band) => {
    const items = events.filter((event) => band.matches(Number(event.normalizedAmountCny || 0)));
    return {
      key: band.key,
      label: band.label,
      count: items.length,
      totalCny: totalAmount(items),
      topCompanies: topCompanies(items, 5)
    };
  });
}

function buildRegionStats(events = []) {
  return Array.from(groupBy(events, (event) => normalizeRegion(event.region)).entries())
    .map(([region, items]) => ({
      region,
      label: region === "CN" ? "中国" : region === "OVERSEAS" ? "海外" : "未分类",
      count: items.length,
      disclosedCount: disclosedEvents(items).length,
      totalCny: totalAmount(items),
      topIndustries: topGroupedValues(items, industryName, 5),
      topCompanies: topCompanies(items, 8)
    }))
    .sort((a, b) => regionOrder(a.region) - regionOrder(b.region) || b.count - a.count || b.totalCny - a.totalCny);
}

function buildIndustryRoundMatrix(events = []) {
  return Array.from(groupBy(events, industryName).entries())
    .map(([industry, items]) => ({
      industry,
      count: items.length,
      rounds: topGroupedValues(items, (event) => normalizeRoundGroup(event.financingRound), 10)
    }))
    .sort((a, b) => b.count - a.count || a.industry.localeCompare(b.industry));
}

function buildCapitalConcentration(amountEvents = [], total = 0) {
  const sorted = [...amountEvents].sort(compareByAmountThenDate);
  const top5AmountCny = totalAmount(sorted.slice(0, 5));
  const top10AmountCny = totalAmount(sorted.slice(0, 10));
  return {
    totalDisclosedAmountCny: total,
    top5AmountCny,
    top5Share: total > 0 ? top5AmountCny / total : 0,
    top10AmountCny,
    top10Share: total > 0 ? top10AmountCny / total : 0
  };
}

function topGroupedValues(items = [], keyFn, limit = 5) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item) || "未分类";
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return Array.from(groups.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

function topCompanies(items = [], limit = 8) {
  return [...items].sort(compareByAmountThenDate).slice(0, limit).map(compactEvent);
}

function compactEvent(event = {}) {
  return {
    companyName: event.companyName || event.displayName || "",
    financingDate: event.financingDate || "",
    financingRound: event.financingRound || "",
    financingAmount: event.financingAmount || "",
    normalizedAmountCny: event.normalizedAmountCny || 0,
    industry: industryName(event),
    region: normalizeRegion(event.region)
  };
}

function compareByAmountThenDate(a = {}, b = {}) {
  const amountDelta = Number(b.normalizedAmountCny || 0) - Number(a.normalizedAmountCny || 0);
  return amountDelta || compareByDateThenAmount(a, b);
}

function compareByDateThenAmount(a = {}, b = {}) {
  const aTime = Date.parse(a.financingDate || a.updatedAt || a.createdAt || "") || 0;
  const bTime = Date.parse(b.financingDate || b.updatedAt || b.createdAt || "") || 0;
  if (aTime !== bTime) return bTime - aTime;
  return String(a.companyName || "").localeCompare(String(b.companyName || ""));
}

function isEarlyStageRound(round = "") {
  return /seed|pre-?a|series\s*a|angel|天使|种子|種子|Pre-?A|A轮|A\+轮|A 轮/i.test(String(round || ""));
}

function normalizeRoundGroup(round = "") {
  const text = String(round || "").trim();
  if (!text) return "未披露";
  if (/seed|种子|種子/i.test(text)) return "Seed/种子轮";
  if (/angel|天使/i.test(text)) return "天使轮";
  if (/pre-?a/i.test(text)) return "Pre-A轮";
  if (/series\s*a|A轮|A\+轮|A1轮|A 轮/i.test(text)) return "A轮";
  if (/series\s*b|B轮|B\+轮|B 轮/i.test(text)) return "B轮";
  if (/series\s*[c-z]|[C-Z]轮|C轮|D轮|E轮|F轮|G轮|H轮/i.test(text)) return "成长轮";
  if (/战略|strategic/i.test(text)) return "战略融资";
  if (/IPO|上市|定增/i.test(text)) return "IPO/上市及再融资";
  return "其他/未标准化";
}

function normalizeInvestors(value) {
  const items = Array.isArray(value) ? value : String(value || "").split(/[、,，;；|/]+/u);
  return Array.from(new Set(items.map((item) => String(item || "").trim()).filter((item) => item && !/未披露|未知|待核验/u.test(item))));
}

function normalizeRegion(value) {
  const region = String(value || "").trim().toUpperCase();
  if (region === "CN") return "CN";
  if (["OVERSEAS", "US", "USA"].includes(region)) return "OVERSEAS";
  return "UNKNOWN";
}

function industryName(event = {}) {
  return event.statisticsIndustry || normalizeIndustry(event.industry || event.tags?.[0] || "未分类");
}

function resolveStatisticsIndustry(event = {}, options = {}) {
  if (typeof options.industryResolver === "function") {
    const resolved = String(options.industryResolver(event) || "").trim();
    if (resolved) return resolved;
  }
  return normalizeIndustry(event.industry || event.tags?.[0] || "未分类");
}

function groupBy(items = [], keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

function disclosedEvents(items = []) {
  return items.filter((event) => Number(event.normalizedAmountCny || 0) > 0);
}

function totalAmount(items = []) {
  return items.reduce((sum, event) => sum + Math.max(0, Number(event.normalizedAmountCny || 0)), 0);
}

function roundGroupOrder(group = "") {
  const order = ["Seed/种子轮", "天使轮", "Pre-A轮", "A轮", "B轮", "成长轮", "战略融资", "IPO/上市及再融资", "其他/未标准化", "未披露"];
  const index = order.indexOf(group);
  return index >= 0 ? index : order.length;
}

function regionOrder(region = "") {
  const order = ["CN", "OVERSEAS", "UNKNOWN"];
  const index = order.indexOf(region);
  return index >= 0 ? index : order.length;
}

module.exports = {
  buildFinancingTrendStatistics,
  compareByAmountThenDate,
  compareByDateThenAmount,
  isEarlyStageRound,
  normalizeRoundGroup,
  normalizeRegion
};
