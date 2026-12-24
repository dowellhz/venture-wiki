"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  isDigestRegion,
  normalizeDigestRegion,
  normalizeReportRegion,
  normalizeReportVariant,
  normalizeWeeklyDigestRegion,
  normalizeWeeklyEventRegion,
  regionForVariant
} = require("../weekly-financing/weekly-financing-region.js");
const { buildWeeklyDigest } = require("../weekly-financing/weekly-financing-digest-service.js");

test("weekly financing region normalizes historical US values to overseas", () => {
  assert.equal(normalizeDigestRegion("US"), "OVERSEAS");
  assert.equal(normalizeReportRegion("us"), "overseas");
  assert.equal(normalizeReportVariant("us"), "overseas");
  assert.equal(regionForVariant("us"), "overseas");
  assert.equal(isDigestRegion("US"), true);
  assert.deepEqual(normalizeWeeklyEventRegion({ id: "legacy", region: "US" }), {
    id: "legacy",
    region: "OVERSEAS"
  });
});

test("weekly financing region preserves canonical values and rejects unknown regions", () => {
  const event = { id: "canonical", region: "OVERSEAS" };
  assert.equal(normalizeWeeklyEventRegion(event), event);
  assert.equal(normalizeDigestRegion("CN"), "CN");
  assert.equal(normalizeReportVariant("healthcare"), "healthcare");
  assert.equal(isDigestRegion("OTHER"), false);
  assert.equal(normalizeWeeklyEventRegion(null), null);
});

test("weekly digest reads historical US events but only emits overseas semantics", () => {
  const digest = buildWeeklyDigest([{
    id: "legacy-us-event",
    region: "US",
    companyName: "Legacy Co",
    financingDate: "2026-07-12",
    financingRound: "Seed"
  }], { from: "2026-07-06", to: "2026-07-12", region: "us" });

  assert.equal(digest.variant, "overseas");
  assert.equal(digest.region, "overseas");
  assert.equal(digest.overseasEvents[0].region, "OVERSEAS");
  assert.equal(Object.hasOwn(digest, "usEvents"), false);
  assert.doesNotMatch(JSON.stringify(digest), /美国/);
});

test("weekly digest migration removes historical US collection keys", () => {
  const digest = normalizeWeeklyDigestRegion({
    variant: "us",
    region: "us",
    usEvents: [{ id: "legacy", region: "US" }],
    usTopAmountEvents: [{ id: "top", region: "US" }],
    trendSnapshot: { region: "us", usEvents: 1 }
  });

  assert.equal(Object.hasOwn(digest, "usEvents"), false);
  assert.equal(Object.hasOwn(digest, "usTopAmountEvents"), false);
  assert.equal(digest.overseasEvents[0].region, "OVERSEAS");
  assert.equal(digest.trendSnapshot.overseasEvents, 1);
  assert.equal(Object.hasOwn(digest.trendSnapshot, "usEvents"), false);
});
