"use strict";

const {
  INDUSTRY_RESEARCH_CONTRACT_VERSION,
  INDUSTRY_RESEARCH_FRAMEWORK_ID,
  createIndustryResearchRequest
} = require("./industry-research-contract.js");
const { getIndustryResearchProfile } = require("./industry-research-profile-registry.js");

function createIndustryResearchSnapshotService({
  normalizeAmount = () => 0,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof normalizeAmount !== "function") throw new TypeError("industry research normalizeAmount port required");

  function buildSnapshot(input = {}) {
    const request = createIndustryResearchRequest(input);
    const profile = getIndustryResearchProfile(request);
    const events = request.events.map((event) => normalizeSnapshotEvent(event, normalizeAmount));
    const dataQuality = buildDataQuality(events);
    const capitalStructure = buildCapitalStructure(events);
    const historicalBaseline = buildHistoricalBaseline(request.financingGrowth);
    const thesisTracker = buildThesisTracker(request.investmentThemes, request.priorTheses, historicalBaseline.available);
    return Object.freeze({
      contractVersion: INDUSTRY_RESEARCH_CONTRACT_VERSION,
      frameworkId: INDUSTRY_RESEARCH_FRAMEWORK_ID,
      snapshotVersion: "1",
      mode: profile.mode,
      cadence: profile.cadence,
      variant: profile.variant,
      title: profile.title,
      period: request.period,
      boundary: buildBoundary(profile, request.taxonomyVersion),
      dataQuality,
      capitalStructure,
      historicalBaseline,
      thesisTracker,
      reportProfile: profile,
      inputRevision: request.inputRevision,
      generatedAt: request.generatedAt || now()
    });
  }

  return Object.freeze({ buildSnapshot });
}

function normalizeSnapshotEvent(event = {}, normalizeAmount) {
  const amountText = cleanText(event.financingAmount || event.amount);
  const amountDisclosure = classifyAmountDisclosure(amountText);
  const normalizedAmountCny = amountDisclosure.kind === "undisclosed"
    ? 0
    : Math.max(0, Math.round(Number(normalizeAmount(amountText)) || 0));
  return {
    id: cleanText(event.id || event.eventId),
    companyName: cleanText(event.companyName || event.displayName),
    region: normalizeRegion(event.region),
    industry: normalizeDimension(event.industry || event.statisticsIndustry, "未分类"),
    round: normalizeDimension(event.financingRound || event.round, "未披露"),
    financingDate: cleanText(event.financingDate || event.date),
    amountText,
    amountDisclosure,
    normalizedAmountCny,
    investorCount: normalizeList(event.investors).length,
    sourceCount: normalizeList(event.sourceUrls).length,
    evidenceLevel: cleanText(event.evidenceLevel) || "unknown"
  };
}

function classifyAmountDisclosure(value = "") {
  const text = cleanText(value);
  if (!text || /未披露|unknown|undisclosed|待核验/iu.test(text)) {
    return { kind: "undisclosed", exact: false, estimated: false };
  }
  if (/数十|数亿|数千|数百|超亿|过亿|近亿|亿元级|千万级|million-plus|approximately|about|circa/iu.test(text)) {
    return { kind: "vague", exact: false, estimated: true };
  }
  if (/(?:至|到|—|–|~|～)\s*(?:[0-9]|\$|¥|€|£)/u.test(text)) {
    return { kind: "range", exact: false, estimated: true };
  }
  if (/估值|valuation/iu.test(text) && !/融资|raised?|funding|round/iu.test(text)) {
    return { kind: "valuation", exact: false, estimated: false };
  }
  return { kind: "exact", exact: true, estimated: false };
}

function buildDataQuality(events = []) {
  const disclosureCounts = countBy(events, (event) => event.amountDisclosure.kind);
  const exactAmountEvents = events.filter((event) => event.amountDisclosure.exact && event.normalizedAmountCny > 0);
  const estimatedAmountEvents = events.filter((event) => event.amountDisclosure.estimated && event.normalizedAmountCny > 0);
  const exactAmountCny = sumAmounts(exactAmountEvents);
  const estimatedPointAmountCny = sumAmounts(estimatedAmountEvents);
  const sourceCoveredCount = events.filter((event) => event.sourceCount > 0).length;
  return {
    eventCount: events.length,
    exactAmountCount: exactAmountEvents.length,
    rangeAmountCount: disclosureCounts.range || 0,
    vagueAmountCount: disclosureCounts.vague || 0,
    valuationOnlyCount: disclosureCounts.valuation || 0,
    undisclosedAmountCount: disclosureCounts.undisclosed || 0,
    exactAmountCny,
    estimatedPointAmountCny,
    exactAmountDisclosureRate: ratio(exactAmountEvents.length, events.length),
    sourceCoveredCount,
    sourceCoverageRate: ratio(sourceCoveredCount, events.length),
    unclassifiedIndustryCount: events.filter((event) => event.industry === "未分类").length,
    missingRoundCount: events.filter((event) => event.round === "未披露").length,
    missingInvestorCount: events.filter((event) => event.investorCount === 0).length,
    warnings: buildDataQualityWarnings(events, disclosureCounts)
  };
}

function buildCapitalStructure(events = []) {
  const exactEvents = events.filter((event) => event.amountDisclosure.exact && event.normalizedAmountCny > 0);
  const totalExactAmountCny = sumAmounts(exactEvents);
  const sortedExact = [...exactEvents].sort((a, b) => b.normalizedAmountCny - a.normalizedAmountCny);
  return {
    eventCount: events.length,
    exactAmountCny: totalExactAmountCny,
    top5ExactAmountShare: ratio(sumAmounts(sortedExact.slice(0, 5)), totalExactAmountCny),
    regions: groupedMetrics(events, (event) => event.region),
    industries: groupedMetrics(events, (event) => event.industry).slice(0, 20),
    rounds: groupedMetrics(events, (event) => event.round).slice(0, 20)
  };
}

function groupedMetrics(events, keyFn) {
  const groups = new Map();
  for (const event of events) {
    const key = keyFn(event);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  return Array.from(groups.entries()).map(([key, items]) => {
    const exact = items.filter((item) => item.amountDisclosure.exact && item.normalizedAmountCny > 0);
    return {
      key,
      eventCount: items.length,
      exactAmountCount: exact.length,
      exactAmountCny: sumAmounts(exact),
      vagueAmountCount: items.filter((item) => item.amountDisclosure.kind === "vague").length,
      undisclosedAmountCount: items.filter((item) => item.amountDisclosure.kind === "undisclosed").length
    };
  }).sort((a, b) => b.eventCount - a.eventCount || b.exactAmountCny - a.exactAmountCny || a.key.localeCompare(b.key));
}

function buildHistoricalBaseline(financingGrowth = null) {
  const buckets = Array.isArray(financingGrowth?.buckets) ? financingGrowth.buckets : [];
  const latest = buckets.at(-1) || null;
  const previous = buckets.at(-2) || null;
  const available = Boolean(latest && previous);
  return {
    available,
    period: cleanText(financingGrowth?.period),
    bucketCount: buckets.length,
    latest: compactBucket(latest),
    previous: compactBucket(previous),
    eventGrowthPercent: available ? numberOrNull(latest.eventGrowthPercent) : null,
    amountGrowthPercent: available ? numberOrNull(latest.amountGrowthPercent) : null,
    warnings: normalizeList(financingGrowth?.warnings)
  };
}

function buildThesisTracker(investmentThemes = null, priorTheses = [], hasHistoricalBaseline = false) {
  const current = Array.isArray(investmentThemes?.themes) ? investmentThemes.themes : [];
  const priorByKey = new Map(priorTheses.map((thesis) => [thesisKey(thesis), thesis]));
  return current.map((theme) => {
    const prior = priorByKey.get(thesisKey(theme));
    return {
      id: cleanText(theme.id),
      name: cleanText(theme.name),
      status: normalizeThesisStatus(theme.priorThesisStatus, Boolean(prior), hasHistoricalBaseline),
      confidence: numberOrNull(theme.confidence),
      observation: cleanText(theme.observation || theme.sharedPattern),
      interpretation: cleanText(theme.interpretation || theme.oneSentenceThesis),
      valueCapture: cleanText(theme.valueCapture || theme.commercialMechanism),
      winnerArchetype: cleanText(theme.winnerArchetype),
      supportingEventIds: normalizeList(theme.eventIds),
      counterEvidence: normalizeList(theme.counterEvidence),
      invalidationConditions: normalizeList(theme.invalidationConditions),
      priorThesisId: cleanText(prior?.id)
    };
  });
}

function buildBoundary(profile, taxonomyVersion) {
  return {
    mode: profile.mode,
    scope: profile.variant,
    taxonomyVersion,
    inclusionRule: profile.mode === "industry_research"
      ? "仅使用经权威主题分类纳入的主营业务公司事件"
      : "使用目标地区内经实体与融资事实核验的事件",
    companyRole: profile.companyRole
  };
}

function buildDataQualityWarnings(events, counts) {
  const warnings = [];
  if (events.length && (counts.vague || 0) / events.length >= 0.2) warnings.push("模糊金额占比达到 20%，不得作为精确披露金额合计");
  const unclassified = events.filter((event) => event.industry === "未分类").length;
  if (events.length && unclassified / events.length >= 0.1) warnings.push("未分类行业占比达到 10%，行业横向比较需降级");
  if (events.some((event) => event.sourceCount === 0)) warnings.push("部分事件缺少可追踪来源");
  return warnings;
}

function compactBucket(bucket) {
  if (!bucket) return null;
  return {
    key: cleanText(bucket.key),
    from: cleanText(bucket.from),
    to: cleanText(bucket.to),
    eventCount: Number(bucket.eventCount || 0),
    disclosedCount: Number(bucket.disclosedCount || 0),
    disclosureRate: numberOrNull(bucket.disclosureRate),
    totalDisclosedAmountCny: Number(bucket.totalDisclosedAmountCny || 0)
  };
}

function normalizeThesisStatus(value, hasPrior, hasHistoricalBaseline) {
  const allowed = new Set(["new", "strengthened", "weakened", "continued", "falsified", "initial_baseline"]);
  if (allowed.has(value)) return value;
  if (!hasHistoricalBaseline) return "initial_baseline";
  return hasPrior ? "continued" : "new";
}

function thesisKey(value = {}) {
  return cleanText(value.id || value.name).normalize("NFKC").toLocaleLowerCase();
}

function countBy(items, keyFn) {
  return items.reduce((counts, item) => {
    const key = keyFn(item);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function sumAmounts(items) {
  return items.reduce((sum, item) => sum + Math.max(0, Number(item.normalizedAmountCny || 0)), 0);
}

function ratio(numerator, denominator) {
  const bottom = Number(denominator || 0);
  return bottom > 0 ? Number((Number(numerator || 0) / bottom).toFixed(4)) : 0;
}

function normalizeRegion(value = "") {
  const text = cleanText(value).toUpperCase();
  if (text === "CN") return "CN";
  if (["OVERSEAS", "US", "USA"].includes(text)) return "OVERSEAS";
  return "UNKNOWN";
}

function normalizeDimension(value, fallback) {
  const text = cleanText(value);
  return text && !/^(?:unknown|undisclosed)$/iu.test(text) ? text : fallback;
}

function normalizeList(value) {
  if (Array.isArray(value)) return value.map(cleanText).filter(Boolean);
  return cleanText(value) ? [cleanText(value)] : [];
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function cleanText(value = "") {
  return String(value || "").trim();
}

module.exports = {
  classifyAmountDisclosure,
  createIndustryResearchSnapshotService
};
