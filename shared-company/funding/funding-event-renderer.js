"use strict";

const {
  cleanFundingValue
} = require("./funding-amount-normalizer.js");
const {
  normalizeFundingRoundForDisplay
} = require("./funding-round-normalizer.js");

function formatFundingEvent(event = {}) {
  return [
    cleanFundingValue(event.date) ? `时间：${cleanFundingValue(event.date)}` : "",
    cleanFundingValue(normalizeFundingRoundForDisplay(event.round))
      ? `轮次：${cleanFundingValue(normalizeFundingRoundForDisplay(event.round))}`
      : "",
    cleanFundingValue(event.amount) ? `金额：${cleanFundingValue(event.amount)}` : "",
    cleanFundingValue(event.transactionQualifier)
      ? `交易阶段：${cleanFundingValue(event.transactionQualifier)}`
      : "",
    cleanFundingValue(formatInvestorNames(event.equityInvestors || event.investors))
      ? `投资方：${cleanFundingValue(formatInvestorNames(event.equityInvestors || event.investors))}`
      : "",
    cleanFundingValue(formatInvestorNames(event.debtProviders))
      ? `债务资金方：${cleanFundingValue(formatInvestorNames(event.debtProviders))}`
      : "",
    cleanFundingValue(formatInvestorNames(event.otherParticipants))
      ? `其他参与方：${cleanFundingValue(formatInvestorNames(event.otherParticipants))}`
      : "",
    cleanFundingValue(event.valuation) ? `估值：${cleanFundingValue(event.valuation)}` : "",
    cleanFundingValue(event.useOfFunds) ? `资金用途：${cleanFundingValue(event.useOfFunds)}` : ""
  ].filter(Boolean).join("；");
}

function formatInvestorNames(value) {
  if (!Array.isArray(value)) return value || "";
  return value.map((item) => typeof item === "object" ? item.name : item).filter(Boolean).join("、");
}

module.exports = {
  formatFundingEvent,
  formatInvestorNames
};
