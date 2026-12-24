"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateManualEvidenceProgress } = require("../radar-company/manual-evidence-progress-contract.js");
const progress = { version: 1, inputRevision: "a".repeat(64), requestKey: "b".repeat(64), urls: ["https://one.test/"],
  completed: [{ url: "https://one.test/", sourceUrl: "https://redirect.test/" }], failures: [],
  fetchBudget: { version: 1, attempts: ["https://one.test/"] } };
test("source progress preserves request versions, redirects and charged attempts without mutable aliases", () => {
  const result = validateManualEvidenceProgress(progress); assert.equal(result.ok, true);
  assert.deepEqual(result.progress, progress);
  result.progress.fetchBudget.attempts.push("https://two.test/"); assert.equal(progress.fetchBudget.attempts.length, 1);
});
test("inconsistent progress, unversioned requests and unknown budget are refused", () => {
  for (const changed of [{ version: 2 }, { requestKey: "unknown" }, { urls: [...progress.urls, ...progress.urls] },
    { completed: [...progress.completed, ...progress.completed] }, { completed: [{ url: "https://other.test/", sourceUrl: "https://redirect.test/" }] },
    { failures: [{ url: progress.urls[0], error: "x".repeat(501) }] }]) {
    assert.equal(validateManualEvidenceProgress({ ...progress, ...changed }).code, "RADAR_SOURCE_PROGRESS_INVALID");
  }
  assert.equal(validateManualEvidenceProgress({ ...progress, fetchBudget: null }).code, "RADAR_EVIDENCE_FETCH_HISTORY_REQUIRED");
  assert.equal(validateManualEvidenceProgress({ ...progress, fetchBudget: { version: 1, attempts: Array(61).fill(progress.urls[0]) } }).code, "RADAR_EVIDENCE_FETCH_BUDGET_INVALID");
});
