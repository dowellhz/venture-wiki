"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createFundingProjectionDriftService } = require("../us-company/funding/funding-projection-drift-service.js");
const { createUsCompanyFundingService } = require("../us-company/funding/us-company-funding-service.js");

test("funding drift service reports stale investors against canonical events", () => {
  const drift = createFundingProjectionDriftService().compare({
    id: "us_quaise",
    title: "Quaise Energy",
    fundingEvents: [{ date: "2026-07-07", round: "Series B", amount: "$134M", investors: "Prelude Ventures, JERA" }],
    formattedSections: {
      本轮融资: { kind: "financingData", section: "本轮融资", rounds: [{ date: "2026-07-07", round: "B轮", amount: "$134M", investors: "首次关闭" }] },
      融资历史: { kind: "financingData", section: "融资历史", rounds: [{ date: "2026-07-07", round: "B轮", amount: "$134M", investors: "首次关闭" }] }
    }
  });

  assert.equal(drift.drifted, true);
  assert.ok(drift.mismatches.some((item) => item.field === "investors" && item.before === "首次关闭"));
});

test("funding drift service accepts projections derived from the same facts", () => {
  const company = {
    id: "us_acme",
    fundingEvents: [{ date: "2026-01-01", round: "Series A", amount: "$10M", investors: "Fund A" }]
  };
  const fundingService = createUsCompanyFundingService();
  const projected = fundingService.apply(company);
  const drift = createFundingProjectionDriftService({ fundingService }).compare(projected);
  assert.equal(drift.drifted, false);
  assert.equal(drift.mismatchCount, 0);
});

test("funding drift service compares canonical stored rows without legacy round parsing", () => {
  const fundingService = createUsCompanyFundingService();
  const company = fundingService.apply({
    id: "us_external_round",
    fundingEvents: [{ round: "external funding round", amount: "$10B", investors: "Coatue Management" }]
  });

  const drift = createFundingProjectionDriftService({ fundingService }).compare(company);
  assert.equal(drift.drifted, false);
  assert.equal(drift.mismatchCount, 0);
});
