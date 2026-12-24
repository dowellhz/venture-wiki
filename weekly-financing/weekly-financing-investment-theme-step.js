"use strict";

async function attachWeeklyInvestmentThemes({
  digest = {},
  events = [],
  investmentThemeService,
  variant = "compare",
  from = "",
  to = "",
  context = {}
} = {}) {
  const historicalBaseline = buildWeeklyInvestmentHistoricalBaseline(digest);
  const result = await investmentThemeService.analyzeThemes({
    events,
    reportKind: "weekly",
    variant,
    from,
    to,
    hasHistoricalBaseline: historicalBaseline.available,
    historicalBaseline
  }, context);
  return { ...digest, investmentThemes: result.analysis };
}

function buildWeeklyInvestmentHistoricalBaseline(digest = {}) {
  const prior = digest.priorWeekContext || {};
  const buckets = Array.isArray(digest.financingGrowth?.buckets)
    ? digest.financingGrowth.buckets.slice(-12).map((bucket) => ({
        from: bucket.from || "",
        to: bucket.to || "",
        eventCount: Number(bucket.eventCount || 0),
        disclosedCount: Number(bucket.disclosedCount || 0),
        totalDisclosedAmountCny: Number(bucket.totalDisclosedAmountCny || 0),
        disclosureRate: Number(bucket.disclosureRate || 0)
      }))
    : [];
  const comparableBuckets = buckets.filter((bucket) => bucket.eventCount > 0);
  const history = Array.isArray(prior.history) ? prior.history.slice(0, 12) : [];
  return {
    available: Boolean(prior.available || comparableBuckets.length >= 2),
    coverage: {
      priorReportAvailable: Boolean(prior.available),
      nonEmptyGrowthBuckets: comparableBuckets.length,
      totalGrowthBuckets: buckets.length
    },
    priorReport: prior.available ? {
      digestId: prior.digestId || "",
      from: prior.from || "",
      to: prior.to || "",
      themes: Array.isArray(prior.themes) ? prior.themes : []
    } : null,
    themeWindows: {
      fourWeeks: summarizeThemeWindow(history, 4),
      twelveWeeks: summarizeThemeWindow(history, 12)
    },
    growthBuckets: buckets,
    warnings: [
      prior.warning,
      ...(digest.financingGrowth?.warnings || [])
    ].filter(Boolean)
  };
}

function summarizeThemeWindow(history = [], limit = 4) {
  const reports = history.slice(0, limit);
  const summaries = new Map();
  for (const report of reports) {
    for (const theme of Array.isArray(report.themes) ? report.themes : []) {
      const key = normalizeThemeKey(theme);
      if (!key) continue;
      const existing = summaries.get(key) || {
        id: theme.id || "",
        name: theme.name || "",
        appearances: 0,
        latestConfidence: Number(theme.confidence || 0),
        latestThesis: theme.thesis || "",
        latestPeriod: report.to || "",
        earliestPeriod: report.to || ""
      };
      existing.appearances += 1;
      existing.earliestPeriod = report.to || existing.earliestPeriod;
      summaries.set(key, existing);
    }
  }
  return {
    reportCount: reports.length,
    themes: [...summaries.values()].sort((left, right) => (
      right.appearances - left.appearances
      || right.latestConfidence - left.latestConfidence
      || left.name.localeCompare(right.name)
    )).slice(0, 20)
  };
}

function normalizeThemeKey(theme = {}) {
  return String(theme.id || theme.name || "").normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase();
}

module.exports = {
  attachWeeklyInvestmentThemes,
  buildWeeklyInvestmentHistoricalBaseline,
  summarizeThemeWindow
};
