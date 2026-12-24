"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  resolveProjectionEligibleEquityInvestors
} = require("../us-company/funding/funding-equity-investor-projection-service.js");

test("equity investor projection prefers accepted structured equity participants", () => {
  const projection = resolveProjectionEligibleEquityInvestors({
    investors: [{ id: "legacy", name: "Legacy Fund" }],
    equityInvestors: [{ id: "equity", name: "Equity Fund", financingRole: "equity_investor" }],
    fieldEvidence: {
      investors: { projectionEligible: false },
      equityInvestors: { projectionEligible: true, confidence: 0.9 }
    }
  });

  assert.equal(projection.projectionEligible, true);
  assert.equal(projection.fieldKey, "equityInvestors");
  assert.deepEqual(projection.investors.map((item) => item.id), ["equity"]);
});

test("equity investor projection excludes debt providers", () => {
  const projection = resolveProjectionEligibleEquityInvestors({
    investors: [
      { id: "equity", name: "Equity Fund", financingRole: "equity_investor" },
      { id: "debt", name: "Example Bank", financingRole: "debt_provider" }
    ],
    fieldEvidence: { investors: { projectionEligible: true } }
  });

  assert.deepEqual(projection.investors.map((item) => item.id), ["equity"]);
});
