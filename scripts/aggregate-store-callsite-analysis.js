"use strict";

const AGGREGATE_STORE_MODULE = "storage/postgres/postgres-wiki-store.js";
const ALLOWED_CATEGORIES = Object.freeze([
  "infrastructure-composition-root",
  "production-composition-root",
  "worker",
  "audit-query",
  "repair-backfill",
  "migration-disaster-recovery",
  "local-explicit-adapter"
]);

function analyzeAggregateStoreCallsites({ dependencyObject = {}, baseline = {} } = {}) {
  const actual = Object.keys(dependencyObject)
    .filter((file) => !file.startsWith("tests/"))
    .filter((file) => file !== AGGREGATE_STORE_MODULE)
    .filter((file) => (dependencyObject[file] || []).includes(AGGREGATE_STORE_MODULE))
    .sort();
  const entries = Array.isArray(baseline.callers) ? baseline.callers : [];
  const expected = entries.map((entry) => entry.file).sort();
  const added = actual.filter((file) => !expected.includes(file));
  const removed = expected.filter((file) => !actual.includes(file));
  const failures = validateBaseline(baseline, entries);

  if (added.length) failures.push(formatDiff("new aggregate Wiki Store callers are not allowed", added));
  if (removed.length) failures.push(formatDiff("removed aggregate Store callers must shrink the baseline", removed));

  return Object.freeze({
    actual: Object.freeze(actual),
    added: Object.freeze(added),
    removed: Object.freeze(removed),
    failures: Object.freeze(failures),
    metrics: Object.freeze({
      currentCallerCount: actual.length,
      initialCallerCount: baseline.initialCallerCount || 0,
      categoryCounts: Object.freeze(countCategories(entries))
    })
  });
}

function validateBaseline(baseline, entries) {
  const failures = [];
  if (baseline.schemaVersion !== 1) failures.push("aggregate Store callsite baseline schemaVersion must be 1");
  if (!Number.isInteger(baseline.initialCallerCount) || baseline.initialCallerCount < entries.length) {
    failures.push("aggregate Store initialCallerCount must be an integer no smaller than the current baseline");
  }
  const duplicates = duplicateValues(entries.map((entry) => entry?.file));
  if (duplicates.length) failures.push(formatDiff("aggregate Store baseline contains duplicate callers", duplicates));
  for (const entry of entries) {
    if (!entry?.file || !entry?.category || !entry?.exitBatch) {
      failures.push(`aggregate Store baseline entry requires file, category and exitBatch: ${JSON.stringify(entry)}`);
      continue;
    }
    if (!ALLOWED_CATEGORIES.includes(entry.category)) {
      failures.push(`${entry.file}: invalid aggregate Store caller category ${entry.category}`);
    }
  }
  return failures;
}

function countCategories(entries) {
  const counts = {};
  for (const category of ALLOWED_CATEGORIES) counts[category] = 0;
  for (const entry of entries) {
    if (Object.hasOwn(counts, entry.category)) counts[entry.category] += 1;
  }
  return counts;
}

function duplicateValues(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates].sort();
}

function formatDiff(label, values) {
  return `${label}:\n  ${values.join("\n  ")}`;
}

function formatAggregateStoreCallsiteSummary(report) {
  const counts = Object.entries(report.metrics.categoryCounts)
    .map(([category, count]) => `${category}=${count}`)
    .join(", ");
  return `Aggregate Store check ${report.failures.length ? "failed" : "passed"}: `
    + `${report.metrics.currentCallerCount}/${report.metrics.initialCallerCount} callers; ${counts}.`;
}

module.exports = {
  AGGREGATE_STORE_MODULE,
  ALLOWED_CATEGORIES,
  analyzeAggregateStoreCallsites,
  formatAggregateStoreCallsiteSummary
};
