"use strict";

const { createHash } = require("node:crypto");

const US_COMPANY_FUNDING_UPDATED_EVENT_TYPE = "us-company.funding-updated.v1";

function createUsCompanyFundingUpdatedEvent({ companyId, projection = null, canonicalEvents = [], occurredAt } = {}) {
  const id = String(companyId || "").trim();
  if (!id) throw new Error("companyId required");
  const sourceRevision = String(projection?.sourceRevision || projection?.sourceHash || "empty").trim();
  const eventId = `us-company-funding-updated-${sha256(`${id}:${sourceRevision}`)}`;
  return {
    eventId,
    eventType: US_COMPANY_FUNDING_UPDATED_EVENT_TYPE,
    aggregateType: "us-company",
    aggregateId: id,
    aggregateRevision: Number(projection?.schemaVersion || 0),
    occurredAt: occurredAt || new Date().toISOString(),
    correlationId: eventId,
    producer: "us-company-funding-store",
    payload: {
      sourceRevision,
      canonicalEventIds: (canonicalEvents || []).map((event) => event?.id).filter(Boolean)
    }
  };
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

module.exports = {
  US_COMPANY_FUNDING_UPDATED_EVENT_TYPE,
  createUsCompanyFundingUpdatedEvent
};
