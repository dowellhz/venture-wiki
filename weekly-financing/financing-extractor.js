"use strict";

const {
  CURRENT_FINANCING_SECTION,
  FINANCING_HISTORY_SECTION,
  getFinancingSectionData,
  normalizeFinancingDataStructure
} = require("../shared-company/company-financing-data-service.js");
const { getEntrySectionText } = require("./common-utils.js");

function extractCompanyFinancing(company = {}) {
  return extractStructuredFinancing(company);
}

function extractEntryFinancing(entry = {}) {
  return extractStructuredFinancing(entry);
}

function extractStructuredFinancing(source = {}) {
  const canonical = pickLatestFinancingRound(source.canonicalFundingEvents);
  if (canonical) return canonical;
  const fundingEvent = pickLatestFinancingRound(source.fundingEvents);
  if (fundingEvent) return fundingEvent;
  const current = getFinancingSectionData(source, CURRENT_FINANCING_SECTION);
  if (current?.rounds?.[0]) return current.rounds[0];
  const directCurrent = pickLatestFinancingRound([
    source.latestFinancing,
    source.latestFunding,
    source.financing,
    source.funding
  ]);
  if (directCurrent) return directCurrent;
  const history = getFinancingSectionData(source, FINANCING_HISTORY_SECTION);
  if (history?.rounds?.length) return pickLatestFinancingRound(history.rounds) || {};
  return pickLatestFinancingRound([
    ...arrayValue(source.financingHistory),
    ...arrayValue(source.fundingRounds),
    ...arrayValue(source.companyIntroData?.financingHistory),
    ...arrayValue(source.companyIntroData?.financing?.rounds)
  ]) || {};
}

function pickLatestFinancingRound(items = []) {
  const rounds = arrayValue(items)
    .map(normalizeFinancingRoundFields)
    .filter((item) => item && typeof item === "object");
  if (!rounds.length) return null;
  const normalized = normalizeFinancingDataStructure({ rounds }, { section: CURRENT_FINANCING_SECTION });
  return normalized?.rounds?.[0] || rounds.find((item) => hasAnyFinancingField(item)) || null;
}

function normalizeFinancingRoundFields(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return {
    ...value,
    date: value.date || value.financingDate || value.fundingDate || value.announcedAt || value.time || "",
    round: value.round || value.financingRound || value.fundingRound || value.stage || "",
    amount: value.amount || value.financingAmount || value.fundingAmount || "",
    investors: value.investors || value.equityInvestors || value.investorNames || value.leadInvestors || value.investor || "",
    valuation: value.valuation || value.financingValuation || ""
  };
}

function hasAnyFinancingField(value = {}) {
  return Boolean(value.date || value.round || value.amount || value.investors || value.valuation);
}

function arrayValue(value) {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function hasEntryFinancingSignal(entry = {}, financingSignalCount = 0) {
  if (financingSignalCount > 0) return true;
  const text = [
    entry.companyIntro,
    entry.summary,
    getEntrySectionText(entry, "融资与股东"),
    getEntrySectionText(entry, "经营进展")
  ].join(" ");
  return /融资|投资方|估值|天使轮|种子轮|Pre-?A|A轮|B轮|C轮|战略投资|股东/i.test(text);
}

function countFinancingSignals(value = {}) {
  const text = JSON.stringify(value || {});
  const matches = text.match(/融资|funding|series|seed|round|raised|投资方|估值|天使轮|种子轮|Pre-?A|[ABCDEF]轮|战略投资/gi);
  const arrayCounts = [
    value.financingHistory,
    value.fundingRounds,
    value.companyIntroData?.financingHistory
  ].filter(Array.isArray).reduce((sum, item) => sum + item.length, 0);
  return Math.max(arrayCounts, matches ? matches.length : 0);
}

function hasFinancingSignal(financing = {}, company = {}) {
  const text = JSON.stringify({
    financing,
    fields: [company.latestFinancing, company.latestFunding, company.financingHistory, company.fundingRounds]
  });
  return /融资|funding|series|seed|round|invest|raised|估值|投资/i.test(text);
}

module.exports = {
  countFinancingSignals,
  extractCompanyFinancing,
  extractEntryFinancing,
  hasEntryFinancingSignal,
  hasFinancingSignal
};
