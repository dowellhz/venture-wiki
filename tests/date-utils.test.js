const test = require("node:test");
const assert = require("node:assert/strict");
const {
  formatDisplayTimestamp,
  normalizeTimestamp,
  parseTimestampMs,
  resolveEntryIngestedAt
} = require("../shared/date-utils.js");

test("date utils normalize legacy Shanghai timestamps without using the host timezone", () => {
  assert.equal(normalizeTimestamp("2026/6/22 14:22:49"), "2026-06-22T06:22:49.000Z");
  assert.equal(normalizeTimestamp("2026/6/22 14:22"), "2026-06-22T06:22:00.000Z");
  assert.equal(normalizeTimestamp("2026/6/22"), "2026-06-21T16:00:00.000Z");
  assert.equal(normalizeTimestamp("2026-06-22 15:01:41"), "2026-06-22T07:01:41.000Z");
  assert.equal(normalizeTimestamp("2026-06-22"), "2026-06-22T00:00:00.000Z");
  assert.equal(normalizeTimestamp("2026-06-22T15:01:41.716Z"), "2026-06-22T15:01:41.716Z");
  assert.equal(parseTimestampMs(""), 0);
});

test("date utils parse Date numeric malformed and normalized date inputs", () => {
  const date = new Date("2026-01-02T03:04:05.000Z");
  assert.equal(parseTimestampMs(date), date.getTime());
  assert.equal(parseTimestampMs(new Date("invalid")), 0);
  assert.equal(parseTimestampMs(1234), 1234);
  assert.equal(parseTimestampMs(Number.NaN), 0);
  assert.equal(parseTimestampMs("not a date"), 0);
  assert.equal(normalizeTimestamp(null), "");
});

test("date utils format full and date-only display values", () => {
  assert.equal(formatDisplayTimestamp(""), "");
  assert.match(formatDisplayTimestamp("2026-01-02T03:04:05.000Z"), /^2026-01-02/);
  assert.match(formatDisplayTimestamp("2026-01-02T03:04:05.000Z", { dateOnly: true }), /^2026-01-02$/);
});

test("resolveEntryIngestedAt covers direct fields sources and missing history", () => {
  assert.equal(resolveEntryIngestedAt({ ingestedAt: "2026-01-01" }), "2026-01-01");
  assert.equal(resolveEntryIngestedAt({}, [{ createdAt: "2026-01-03" }]), "2026-01-03");
  assert.equal(resolveEntryIngestedAt({ versions: "bad" }), "");
});

test("resolveEntryIngestedAt prefers stable ingest fields over updatedAt", () => {
  const entry = {
    createdAt: "",
    ingestedAt: "",
    updatedAt: "2026-06-22T15:01:41.716Z",
    versions: [
      { at: "2026-06-22T15:01:41.716Z", reason: "修复" },
      { at: "2026/6/22 14:22:49", reason: "初版" }
    ]
  };

  assert.equal(resolveEntryIngestedAt(entry), "2026/6/22 14:22:49");
});
