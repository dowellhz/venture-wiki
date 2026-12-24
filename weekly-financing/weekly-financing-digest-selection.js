"use strict";

const { eventRankScore, parseFinancingAmountCny } = require("./weekly-financing-data-service.js");
const {
  normalizeFinancingIndustry
} = require("../shared-company/financing-industry-normalizer.js");

const normalizeIndustry = normalizeFinancingIndustry;

function selectTopAmountEvents(events = [], { limit = 10 } = {}) {
  const safeLimit = Math.max(1, Number(limit) || 10);
  const withAmount = [...events]
    .filter((event) => parseFinancingAmountCny(event.financingAmount) > 0)
    .sort((a, b) => parseFinancingAmountCny(b.financingAmount) - parseFinancingAmountCny(a.financingAmount) || eventRankScore(b) - eventRankScore(a))
    .slice(0, safeLimit);
  if (withAmount.length >= safeLimit) return withAmount;
  const selected = new Set(withAmount);
  const fallback = [...events]
    .filter((event) => !selected.has(event))
    .sort((a, b) => eventRankScore(b) - eventRankScore(a));
  return [...withAmount, ...fallback].slice(0, safeLimit);
}

function selectEarlyStageEvents(events = [], { limit = 10 } = {}) {
  return [...events]
    .filter((event) => isEarlyStageRound(event.financingRound))
    .sort(compareKeyCompanyEvents)
    .slice(0, Math.max(1, Number(limit) || 10));
}

function isEarlyStageRound(round = "") {
  return /seed|pre-?a|series\s*a|angel|天使|种子|種子|Pre-?A|A轮|A\+轮|A 轮/i.test(String(round || ""));
}

function selectKeyCompanies(events = [], { limit = 8 } = {}) {
  const selected = [];
  const perRegion = new Map();
  const perIndustry = new Map();
  for (const event of [...events].sort(compareKeyCompanyEvents)) {
    if (selected.length >= limit) break;
    if (event.evidenceLevel === "pending") continue;
    const regionCount = perRegion.get(event.region) || 0;
    const regionCap = Math.max(2, Math.ceil(limit / 2));
    if (regionCount >= regionCap && events.some((candidate) => candidate.region !== event.region && !selected.includes(candidate))) continue;
    const industryKey = normalizeIndustry(event.industry || event.tags?.[0] || "未分类");
    const industryCount = perIndustry.get(industryKey) || 0;
    if (industryCount >= 2) continue;
    selected.push(event);
    perRegion.set(event.region, regionCount + 1);
    perIndustry.set(industryKey, industryCount + 1);
  }
  if (selected.length < Math.min(limit, events.length)) {
    for (const event of events) {
      if (selected.length >= limit) break;
      if (!selected.includes(event) && event.evidenceLevel !== "pending") selected.push(event);
    }
  }
  return selected;
}

function compareKeyCompanyEvents(a = {}, b = {}) {
  if (Boolean(a.isBackfill) !== Boolean(b.isBackfill)) return a.isBackfill ? 1 : -1;
  const aDate = Date.parse(a.isBackfill ? (a.createdAt || a.updatedAt || a.financingDate || "") : (a.financingDate || a.updatedAt || ""));
  const bDate = Date.parse(b.isBackfill ? (b.createdAt || b.updatedAt || b.financingDate || "") : (b.financingDate || b.updatedAt || ""));
  const aTime = Number.isFinite(aDate) ? aDate : 0;
  const bTime = Number.isFinite(bDate) ? bDate : 0;
  if (aTime !== bTime) return bTime - aTime;
  return eventRankScore(b) - eventRankScore(a);
}

module.exports = {
  compareKeyCompanyEvents,
  isEarlyStageRound,
  normalizeIndustry: normalizeFinancingIndustry,
  selectEarlyStageEvents,
  selectKeyCompanies,
  selectTopAmountEvents
};
