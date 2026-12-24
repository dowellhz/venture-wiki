"use strict";

const EQUITY_INVESTOR_FIELDS = Object.freeze(["equityInvestors", "investors"]);

function resolveProjectionEligibleEquityInvestors(event = {}) {
  for (const fieldKey of EQUITY_INVESTOR_FIELDS) {
    const fieldEvidence = event.fieldEvidence?.[fieldKey];
    if (fieldEvidence?.projectionEligible !== true) continue;
    const investors = readEquityInvestors(event, fieldKey);
    if (!investors.length) continue;
    return { fieldKey, fieldEvidence, investors, projectionEligible: true };
  }
  return { fieldKey: "", fieldEvidence: null, investors: [], projectionEligible: false };
}

function readEquityInvestors(event, fieldKey) {
  const participants = Array.isArray(event[fieldKey]) ? event[fieldKey] : [];
  return participants.filter(isEquityInvestor);
}

function isEquityInvestor(investor = {}) {
  const financingRole = String(investor?.financingRole || investor?.fundingRole || "").trim();
  return financingRole !== "debt_provider" && financingRole !== "other";
}

module.exports = {
  EQUITY_INVESTOR_FIELDS,
  resolveProjectionEligibleEquityInvestors
};
