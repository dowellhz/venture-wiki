"use strict";

const FUNDING_AMOUNT_SCOPES = Object.freeze({
  ROUND: "round",
  CUMULATIVE: "cumulative",
  UNKNOWN: "unknown"
});

function normalizeFundingAmountScope(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  return Object.values(FUNDING_AMOUNT_SCOPES).includes(normalized)
    ? normalized
    : FUNDING_AMOUNT_SCOPES.UNKNOWN;
}

function isCumulativeFundingAmount(value = {}) {
  return normalizeFundingAmountScope(
    value.fundingAmountScope || value.amountScope
  ) === FUNDING_AMOUNT_SCOPES.CUMULATIVE;
}

module.exports = {
  FUNDING_AMOUNT_SCOPES,
  isCumulativeFundingAmount,
  normalizeFundingAmountScope
};
