"use strict";

const {
  US_COMPANY_FUNDING_UPDATED_EVENT_TYPE
} = require("../us-company/funding/funding-updated-event.js");

function createInvestorRelationshipSubscription({ projectFundingRelationships } = {}) {
  if (typeof projectFundingRelationships !== "function") {
    throw new Error("projectFundingRelationships is required");
  }
  return Object.freeze({
    eventType: US_COMPANY_FUNDING_UPDATED_EVENT_TYPE,
    consumer: "investor-company-relationship-projection",
    effectKey: (event) => `${event.aggregateId}:${event.payload?.sourceRevision || event.eventId}`,
    handler: async (event) => {
      const result = await projectFundingRelationships({
        companyId: event.aggregateId,
        sourceRevision: event.payload?.sourceRevision || "",
        eventId: event.eventId
      });
      if (result?.ok === false) throw Object.assign(
        new Error(result.error || "Investor relationship projection failed"),
        { code: result.code || "INVESTOR_RELATIONSHIP_PROJECTION_FAILED" }
      );
      return result;
    }
  });
}

module.exports = { createInvestorRelationshipSubscription };
