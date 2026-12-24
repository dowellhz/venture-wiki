"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  AGGREGATE_STORE_MODULE,
  ALLOWED_CATEGORIES,
  analyzeAggregateStoreCallsites
} = require("../scripts/aggregate-store-callsite-analysis.js");

const baseline = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, "aggregate-store-callsites.baseline.json"),
  "utf8"
));

test("aggregate Wiki Store callers stay on an explicit shrinking baseline", () => {
  assert.equal(baseline.schemaVersion, 1);
  assert.equal(baseline.initialCallerCount, 65);
  assert.equal(new Set(baseline.callers.map((entry) => entry.file)).size, baseline.callers.length);
  assert.ok(baseline.callers.length <= baseline.initialCallerCount);
  for (const entry of baseline.callers) {
    assert.ok(ALLOWED_CATEGORIES.includes(entry.category), `${entry.file} has a valid category`);
    assert.ok(entry.exitBatch, `${entry.file} has an exit batch`);
  }
});

test("aggregate Store guard rejects a new caller", () => {
  const report = analyzeAggregateStoreCallsites({
    dependencyObject: {
      "scripts/existing.js": [AGGREGATE_STORE_MODULE],
      "scripts/new.js": [AGGREGATE_STORE_MODULE]
    },
    baseline: fixtureBaseline(["scripts/existing.js"])
  });
  assert.deepEqual(report.added, ["scripts/new.js"]);
  assert.match(report.failures.join("\n"), /new aggregate Wiki Store callers/);
});

test("aggregate Store guard requires a removed caller to shrink the baseline", () => {
  const report = analyzeAggregateStoreCallsites({
    dependencyObject: { "scripts/existing.js": [] },
    baseline: fixtureBaseline(["scripts/existing.js"])
  });
  assert.deepEqual(report.removed, ["scripts/existing.js"]);
  assert.match(report.failures.join("\n"), /must shrink the baseline/);
});

test("aggregate Store baseline rejects missing ownership classification", () => {
  const report = analyzeAggregateStoreCallsites({
    dependencyObject: { "scripts/existing.js": [AGGREGATE_STORE_MODULE] },
    baseline: {
      schemaVersion: 1,
      initialCallerCount: 1,
      callers: [{ file: "scripts/existing.js", category: "", exitBatch: "" }]
    }
  });
  assert.match(report.failures.join("\n"), /requires file, category and exitBatch/);
});

function fixtureBaseline(files) {
  return {
    schemaVersion: 1,
    initialCallerCount: files.length,
    callers: files.map((file) => ({ file, category: "worker", exitBatch: "C3-worker" }))
  };
}
