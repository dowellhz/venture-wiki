"use strict";

const {
  compareFundingRoundsByProgression
} = require("../shared-company/funding/funding-round-normalizer.js");
const {
  normalizeFundingRoundForDisplay
} = require("../shared-company/funding/funding-round-normalizer.js");
const { isCumulativeFundingAmount } = require("../shared-company/funding/funding-amount-scope.js");

function buildUsCompanyFinancingRounds(company = {}) {
  const events = Array.isArray(company.canonicalFundingEvents) && company.canonicalFundingEvents.length
    ? company.canonicalFundingEvents
    : Array.isArray(company.fundingEvents) && company.fundingEvents.length
    ? company.fundingEvents
    : [{
        date: company.fundingDate || "",
        round: company.fundingRound || "",
        amount: company.fundingAmount || "",
        investors: company.investors || "",
        valuation: company.valuation || "",
        useOfFunds: company.useOfFunds || ""
      }];
  return events
    .filter((event) => !isCumulativeFundingAmount(event))
    .map((event) => ({
      type: event.type || event.eventType || "financing_round",
      date: cleanUsCompanyOptionalValue(formatDateOnly(event.date || event.fundingDate || "")),
      round: cleanUsCompanyOptionalValue(normalizeUsFundingRoundForCompanyFormatter(event.round || event.stage || "")),
      amount: cleanUsCompanyOptionalValue(event.amount || event.fundingAmount || ""),
      investors: cleanUsCompanyOptionalValue(formatInvestorNames(event.investors)),
      valuation: cleanUsCompanyOptionalValue(event.valuation || ""),
      useOfFunds: cleanUsCompanyOptionalValue(event.useOfFunds || ""),
      sourceRefs: Array.isArray(event.sourceRefs) ? event.sourceRefs : []
    }))
    .filter((event) => event.date || event.round || event.amount || event.investors || event.valuation || event.useOfFunds)
    .filter((event) => !isMalformedFinancingRound(event))
    .reduce(dedupeUsCompanyFinancingRound, [])
    .sort(compareUsCompanyFinancingRoundsAsc);
}

function buildFundingText(company = {}) {
  if (isCumulativeFundingAmount(company)) return "";
  const round = normalizeUsFundingRoundForCompanyFormatter(company.fundingRound);
  const fields = [
    cleanUsCompanyOptionalValue(company.fundingDate) ? `时间：${formatDateOnly(company.fundingDate)}` : "",
    cleanUsCompanyOptionalValue(round) ? `轮次：${cleanUsCompanyOptionalValue(round)}` : "",
    cleanUsCompanyOptionalValue(company.fundingAmount) ? `金额：${cleanUsCompanyOptionalValue(company.fundingAmount)}` : "",
    cleanUsCompanyOptionalValue(company.investors) ? `投资方：${cleanUsCompanyOptionalValue(company.investors)}` : ""
  ].filter(Boolean);
  return fields.join("；");
}

function formatFundingEvent(event = {}) {
  const round = normalizeUsFundingRoundForCompanyFormatter(event.round);
  return [
    cleanUsCompanyOptionalValue(event.date) ? `时间：${formatDateOnly(event.date)}` : "",
    cleanUsCompanyOptionalValue(round) ? `轮次：${cleanUsCompanyOptionalValue(round)}` : "",
    cleanUsCompanyOptionalValue(event.amount) ? `金额：${cleanUsCompanyOptionalValue(event.amount)}` : "",
    cleanUsCompanyOptionalValue(formatInvestorNames(event.investors)) ? `投资方：${cleanUsCompanyOptionalValue(formatInvestorNames(event.investors))}` : "",
    cleanUsCompanyOptionalValue(event.sourceTitle) ? `来源：${cleanUsCompanyOptionalValue(event.sourceTitle)}` : ""
  ].filter(Boolean).join("；");
}

function formatInvestorNames(value) {
  if (!Array.isArray(value)) return value || "";
  return value.map((item) => typeof item === "object" ? item.name : item).filter(Boolean).join("、");
}

function isMalformedFinancingRound(event = {}) {
  const date = String(event.date || "").trim();
  return /^时间[：:]/.test(date);
}

function dedupeUsCompanyFinancingRound(rounds = [], event = {}) {
  const key = financingRoundDedupeKey(event);
  const existingIndex = rounds.findIndex((item) => financingRoundDedupeKey(item) === key);
  if (existingIndex < 0) return [...rounds, event];
  const existing = rounds[existingIndex];
  const preferred = preferFinancingRound(existing, event);
  if (preferred === existing) return rounds;
  return rounds.map((item, index) => index === existingIndex ? preferred : item);
}

function financingRoundDedupeKey(event = {}) {
  return [
    financingDateRank(event.date) || String(event.date || "").trim().toLowerCase(),
    normalizeUsFundingRoundForCompanyFormatter(event.round).toLowerCase(),
    normalizeFinancingAmountKey(event.amount),
    normalizeInvestorKey(event.investors),
    normalizeFinancingAmountKey(event.valuation)
  ].join("|");
}

function preferFinancingRound(left = {}, right = {}) {
  return financingRoundCompletenessScore(right) > financingRoundCompletenessScore(left) ? right : left;
}

function financingRoundCompletenessScore(event = {}) {
  return ["date", "round", "amount", "investors", "valuation", "useOfFunds"]
    .reduce((score, field) => score + (String(event[field] || "").trim() ? 1 : 0), 0);
}

function compareUsCompanyFinancingRoundsAsc(a = {}, b = {}) {
  const roundDelta = compareFundingRoundsByProgression(a.round, b.round);
  if (roundDelta) return roundDelta;
  const leftDate = financingDateRank(a.date);
  const rightDate = financingDateRank(b.date);
  if (leftDate && rightDate && leftDate !== rightDate) return leftDate - rightDate;
  if (leftDate && !rightDate) return -1;
  if (!leftDate && rightDate) return 1;
  return String(a.amount || "").localeCompare(String(b.amount || ""));
}

function financingDateRank(value = "") {
  const text = String(value || "").trim();
  if (!text) return 0;
  const match = text.match(/(20\d{2}|19\d{2})(?:[-/.年](\d{1,2}))?(?:[-/.月](\d{1,2}))?/);
  if (!match) return 0;
  const year = Number(match[1]);
  const month = Number(match[2] || 1);
  const day = Number(match[3] || 1);
  return year * 10000 + month * 100 + day;
}

function normalizeFinancingAmountKey(value = "") {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return "";
  const money = text.match(/(?:us)?\$?\s*([0-9][0-9,.]*)\s*(billion|bn|b|million|mn|m|thousand|k)?\b/i);
  if (!money) return text.replace(/\s+/g, "");
  const number = Number(money[1].replace(/,/g, ""));
  if (!Number.isFinite(number)) return text.replace(/\s+/g, "");
  const unit = String(money[2] || "").toLowerCase();
  const multiplier = /^(billion|bn|b)$/.test(unit) ? 1_000_000_000
    : /^(million|mn|m)$/.test(unit) ? 1_000_000
      : /^(thousand|k)$/.test(unit) ? 1_000
        : 1;
  return String(Math.round(number * multiplier));
}

function normalizeInvestorKey(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*[,;、，]\s*/g, ",")
    .trim();
}

function normalizeUsFundingRoundForCompanyFormatter(value = "") {
  return normalizeFundingRoundForDisplay(value);
}

function cleanUsCompanyOptionalValue(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || /^(?:未披露|暂无|未知|不详|N\/A|NA|-|—)$/i.test(text)) return "";
  return text;
}

function formatDateOnly(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const isoDate = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDate) return isoDate[1];
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) return text;
  return new Date(timestamp).toISOString().slice(0, 10);
}

module.exports = {
  buildFundingText,
  buildUsCompanyFinancingRounds,
  cleanUsCompanyOptionalValue,
  formatDateOnly,
  formatFundingEvent,
  normalizeUsFundingRoundForCompanyFormatter
};
