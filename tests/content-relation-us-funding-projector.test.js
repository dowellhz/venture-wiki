"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  projectUsCompanyFundingRelations
} = require("../content-relation/projectors/us-company-funding-relation-projector.js");

test("US funding projector creates company event and accepted investor relations", () => {
  const projection = projectUsCompanyFundingRelations({
    id: "us_company_1",
    title: "Acme AI"
  }, [{
    id: "funding_event_1",
    date: "2026-07-01",
    round: "Series A",
    amount: "$20M",
    investors: [{
      id: "investor_1",
      name: "Example Ventures",
      normalizedName: "example ventures",
      entityType: "organization",
      role: "lead"
    }],
    fieldEvidence: {
      amount: {
        projectionEligible: true,
        confidence: 0.9,
        sourceRefs: [{ url: "https://example.com/funding", quote: "raised $20M" }]
      },
      investors: {
        projectionEligible: true,
        confidence: 0.85,
        sourceRefs: [{ url: "https://example.com/funding", quote: "led by Example Ventures" }]
      }
    }
  }], { sourceRevision: "revision_1" });

  assert.deepEqual(projection.assertions.map((item) => item.predicate), [
    "company_raised_funding",
    "funding_event_has_investor"
  ]);
  assert.equal(projection.nodes.find((item) => item.displayType === "funding_event").canonicalRefId, "funding_event_1");
  assert.equal(
    projection.nodes.find((item) => item.displayType === "funding_event").label,
    "Acme AI · 2026-07-01 · Series A · $20M"
  );
  assert.equal(projection.nodes.find((item) => item.displayType === "investor").data.entityType, "organization");
  assert.equal(projection.evidence.length, 3);
});

test("US funding projector excludes pending events and pending investor claims", () => {
  const projection = projectUsCompanyFundingRelations({
    id: "us_company_1",
    title: "Acme AI"
  }, [{
    id: "pending_event",
    round: "Seed",
    investors: [{ id: "investor_pending", name: "Unverified Fund" }],
    fieldEvidence: {
      round: { projectionEligible: false, status: "pending", sourceRefs: [] },
      investors: { projectionEligible: false, status: "pending", sourceRefs: [] }
    }
  }, {
    id: "accepted_event",
    round: "Series A",
    investors: [{ id: "investor_pending", name: "Unverified Fund" }],
    fieldEvidence: {
      round: { projectionEligible: true, confidence: 0.8, sourceRefs: [] },
      investors: { projectionEligible: false, status: "pending", sourceRefs: [] }
    }
  }], { sourceRevision: "revision_1" });

  assert.equal(projection.assertions.length, 1);
  assert.equal(projection.assertions[0].predicate, "company_raised_funding");
  assert.equal(projection.nodes.some((item) => item.canonicalRefId === "pending_event"), false);
  assert.equal(projection.nodes.some((item) => item.displayType === "investor"), false);
});

test("US funding projector uses accepted equity investor evidence", () => {
  const projection = projectUsCompanyFundingRelations({
    id: "us_company_1",
    title: "Acme AI"
  }, [{
    id: "accepted_equity_event",
    round: "Series B",
    investors: [{ id: "legacy_investor", name: "Unverified Fund" }],
    equityInvestors: [{
      id: "investor_equity_1",
      name: "Equity Fund",
      normalizedName: "equity fund",
      financingRole: "equity_investor"
    }],
    fieldEvidence: {
      round: { projectionEligible: true, confidence: 0.8, sourceRefs: [] },
      investors: { projectionEligible: false, confidence: 0.4, sourceRefs: [] },
      equityInvestors: {
        projectionEligible: true,
        confidence: 0.9,
        sourceRefs: [{ url: "https://example.com/equity", quote: "Equity Fund led the round" }]
      }
    }
  }]);

  const investorRelation = projection.assertions.find((item) => item.predicate === "funding_event_has_investor");
  assert.equal(
    projection.nodes.find((item) => item.id === investorRelation.objectNodeId).canonicalRefId,
    "investor_equity_1"
  );
  assert.equal(investorRelation.data.evidenceField, "equityInvestors");
  assert.equal(projection.nodes.some((item) => item.canonicalRefId === "legacy_investor"), false);
  assert.equal(projection.evidence.some((item) => item.url === "https://example.com/equity"), true);
});
