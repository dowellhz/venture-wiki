"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  fundingEventsEquivalent
} = require("../shared-company/funding/funding-claim-model.js");

test("funding event equivalence accepts matching known facts without requiring optional fields", () => {
  assert.equal(fundingEventsEquivalent(
    { round: "Series A" },
    { round: "A轮", amount: "$10M" }
  ), true);
});

test("funding event equivalence rejects conflicts in any jointly known core fact", () => {
  assert.equal(fundingEventsEquivalent(
    { date: "2025-01", round: "A轮" },
    { date: "2026-01", round: "A轮" }
  ), false);
  assert.equal(fundingEventsEquivalent(
    { round: "A轮", amount: "$10M" },
    { round: "A轮", amount: "$12M" }
  ), false);
});

test("funding event equivalence rejects records without comparable core facts", () => {
  assert.equal(fundingEventsEquivalent(
    { sourceUrl: "https://example.com/one" },
    { sourceUrl: "https://example.com/two" }
  ), false);
});
