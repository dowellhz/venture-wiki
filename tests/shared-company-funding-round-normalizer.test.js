"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  fundingRoundProgressionRank,
  normalizeFundingRoundForDisplay
} = require("../shared-company/funding/funding-round-normalizer.js");

test("shared funding round normalizer preserves seed extension labels and progression", () => {
  assert.equal(normalizeFundingRoundForDisplay("pre-seed"), "Pre-Seed轮");
  assert.equal(normalizeFundingRoundForDisplay("Seed++"), "种子++轮");
  assert.equal(normalizeFundingRoundForDisplay("种子++轮"), "种子++轮");
  assert.ok(fundingRoundProgressionRank("种子轮") < fundingRoundProgressionRank("种子+轮"));
  assert.ok(fundingRoundProgressionRank("种子+轮") < fundingRoundProgressionRank("种子++轮"));
});

test("shared funding round normalizer ranks angel extensions after the base angel round", () => {
  assert.ok(fundingRoundProgressionRank("天使轮") < fundingRoundProgressionRank("天使+轮"));
  assert.ok(fundingRoundProgressionRank("天使+轮") < fundingRoundProgressionRank("天使++轮"));
  assert.ok(fundingRoundProgressionRank("Angel") < fundingRoundProgressionRank("Angel+"));
});

test("shared funding round normalizer preserves pre-Series rounds and their progression", () => {
  assert.equal(normalizeFundingRoundForDisplay("pre-Series A"), "Pre-A轮");
  assert.equal(normalizeFundingRoundForDisplay("Pre-Series B"), "Pre-B轮");
  assert.ok(fundingRoundProgressionRank("Pre-A轮") < fundingRoundProgressionRank("A轮"));
  assert.ok(fundingRoundProgressionRank("Pre-B轮") < fundingRoundProgressionRank("B轮"));
  assert.ok(fundingRoundProgressionRank("Pre-A轮") < fundingRoundProgressionRank("Pre-A+轮"));
});
