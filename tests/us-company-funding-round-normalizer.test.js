"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  compareFundingRoundsByProgression,
  fundingRoundProgressionRank
} = require("../shared-company/funding/funding-round-normalizer.js");

test("US funding round progression ranks seed before lettered rounds", () => {
  const rounds = ["Series B", "A轮", "IPO", "Seed", "Pre-Seed", "天使轮"];

  assert.deepEqual(rounds.sort(compareFundingRoundsByProgression), [
    "Pre-Seed",
    "Seed",
    "天使轮",
    "A轮",
    "Series B",
    "IPO"
  ]);
  assert.ok(fundingRoundProgressionRank("A+轮") < fundingRoundProgressionRank("Series B"));
});

test("US funding round progression leaves unrecognized labels after known rounds", () => {
  assert.deepEqual(["Undisclosed Round", "Series A", "Seed"].sort(compareFundingRoundsByProgression), [
    "Seed",
    "Series A",
    "Undisclosed Round"
  ]);
});
