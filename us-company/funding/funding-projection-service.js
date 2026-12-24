"use strict";

const {
  FUNDING_PROJECTION_SCHEMA_VERSION,
  createFundingProjectionService: createSharedFundingProjectionService
} = require("../../shared-company/funding/funding-projection-service.js");

function createFundingProjectionService(options = {}) {
  return createSharedFundingProjectionService({
    ...options,
    kind: options.kind || "us_company_funding_projection"
  });
}

module.exports = {
  FUNDING_PROJECTION_SCHEMA_VERSION,
  createFundingProjectionService
};
