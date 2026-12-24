"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildFinancingGrowthSeries,
  percentageChange,
  resolveFinancingGrowthWindow
} = require("../financing-trends/financing-growth-series.js");

test("financing growth series builds twelve weekly buckets and preserves missing amounts", () => {
  const growth = buildFinancingGrowthSeries([
    event("2026-07-20", "1亿元"),
    event("2026-07-27", "未披露"),
    event("2026-07-29", "2亿元")
  ], {
    period: "weekly",
    from: "2026-07-27",
    to: "2026-08-02"
  });

  assert.equal(growth.buckets.length, 12);
  assert.equal(growth.buckets.at(-2).eventCount, 1);
  assert.equal(growth.buckets.at(-1).eventCount, 2);
  assert.equal(growth.buckets.at(-1).eventGrowthPercent, 100);
  assert.equal(growth.buckets.at(-1).disclosedCount, 1);
  assert.equal(growth.buckets.at(-1).amountGrowthPercent, 100);
  assert.equal(growth.charts[1].series[0].values.filter(Number.isFinite).length, 2);
  assert.equal(growth.disclosurePolicy.undisclosedAmountTreatment, "missing");
});

test("financing growth series excludes incomplete calendar month and applies disclosure quality gate", () => {
  const growth = buildFinancingGrowthSeries([
    event("2026-06-10", "1亿元"),
    event("2026-07-01", "2亿元"),
    event("2026-07-02", "未披露"),
    event("2026-07-03", "未披露")
  ], {
    period: "monthly",
    to: "2026-08-16"
  });

  assert.equal(growth.buckets.at(-1).key, "2026-07");
  assert.equal(growth.buckets.at(-1).disclosureRate, 1 / 3);
  assert.equal(growth.buckets.at(-1).amountGrowthPercent, null);
  assert.match(growth.warnings.join(" "), /披露率低于 40%/);
});

test("financing growth window and percentage changes are deterministic", () => {
  assert.deepEqual(resolveFinancingGrowthWindow({
    period: "weekly",
    from: "2026-07-27",
    to: "2026-08-02",
    bucketCount: 2
  }), { from: "2026-07-20", to: "2026-08-02" });
  assert.equal(percentageChange(8, 4), 100);
  assert.equal(percentageChange(2, 4), -50);
  assert.equal(percentageChange(2, 0), null);
});

function event(financingDate, financingAmount) {
  return { financingDate, financingAmount };
}
