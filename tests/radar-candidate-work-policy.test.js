"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { canWorkOnFailedCandidate, FAILED_CANDIDATE_WORK_PURPOSES } = require("../shared/radar-candidate-work-policy.js");

test("only explicitly supported correction work can operate on a failed candidate", () => {
  assert.equal(canWorkOnFailedCandidate("correct_name"), true);
  assert.equal(canWorkOnFailedCandidate("evaluate_manual_evidence"), true);
  for (const purpose of ["enqueue_ingest", "normalize_semantics", "", undefined, "unknown"]) {
    assert.equal(canWorkOnFailedCandidate(purpose), false);
  }
  assert.equal(Object.isFrozen(FAILED_CANDIDATE_WORK_PURPOSES), true);
});
