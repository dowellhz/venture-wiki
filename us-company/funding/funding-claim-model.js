"use strict";

const sharedFundingClaimModel = require("../../shared-company/funding/funding-claim-model.js");

function fundingClaimsFromEvents(company = {}, options = {}) {
  return sharedFundingClaimModel.fundingClaimsFromEvents(company, {
    entityType: "US公司",
    ...options
  });
}

function fundingClaimsFromCompanyIntro(company = {}, options = {}) {
  return sharedFundingClaimModel.fundingClaimsFromCompanyIntro(company, {
    entityType: "US公司",
    ...options
  });
}

module.exports = {
  ...sharedFundingClaimModel,
  fundingClaimsFromCompanyIntro,
  fundingClaimsFromEvents
};
