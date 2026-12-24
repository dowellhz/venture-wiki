"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { manualEvidenceReviewSnapshotHash } = require("../shared/manual-evidence-review-contract.js");
test("review fingerprints ignore observation time but retain lease dates and ledger revisions", () => {
  const row = { version: 1, ledger_revision: 2, lease_expires_at: new Date("2026-09-30T00:00:00Z") };
  const hash = manualEvidenceReviewSnapshotHash(row);
  assert.equal(manualEvidenceReviewSnapshotHash({ ...row, observed_at: "later" }), hash);
  assert.notEqual(manualEvidenceReviewSnapshotHash({ ...row, ledger_revision: 3 }), hash);
  assert.notEqual(manualEvidenceReviewSnapshotHash({ ...row, lease_expires_at: new Date("2026-09-30T00:01:00Z") }), hash);
});
