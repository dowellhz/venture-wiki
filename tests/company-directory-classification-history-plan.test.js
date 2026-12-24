"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { planClassificationHistory } = require("../company/company-directory-classification-history-plan.js");
const root = () => ({ id: "root", type: "company-directory-classification", status: "failed", version: 3,
  payload: { entryId: "e", sourceSignature: "s", attempt: 1, retryLimit: 3, retryDeadline: "2026-09-30T00:00:00.000Z" }, checkpoint: {} });
const plan = jobs => planClassificationHistory({ entryId: "e", sourceSignature: "s", jobs });

test("classification adoption preserves frozen policy and fingerprints complete persisted artifacts", () => {
  const first = root();
  const next = { ...root(), id: "child", payload: { ...first.payload, attempt: 2, retryOfJobId: first.id },
    checkpoint: { companyDirectoryClassification: { result: "private artifact" } } };
  const result = plan([next, first]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.jobIds, ["root", "child"]);
  assert.equal(result.attempt, 2);
  assert.equal(result.newAllowance, 0);
  assert.equal(result.checkpointAvailable, true);
  assert.equal(result.fingerprint, plan([first, next]).fingerprint);
  assert.equal(JSON.stringify(result).includes("private artifact"), false);
  next.checkpoint.companyDirectoryClassification.result = "changed";
  assert.notEqual(result.fingerprint, plan([first, next]).fingerprint);
});

test("ambiguous, incomplete, active, or unfrozen classification histories cannot be silently adopted", () => {
  const first = root();
  for (const jobs of [[], [{ ...first, status: "running" }], [{ ...first, payload: { ...first.payload, retryLimit: undefined } }],
    [first, { ...first, id: "other" }], [first, { ...first, id: "child", payload: { ...first.payload, attempt: 2, retryOfJobId: "missing" } }],
    [{ ...first, payload: { ...first.payload, sourceSignature: "" } }], Array.from({ length: 101 }, (_, i) => ({ ...first, id: String(i) }))]) {
    assert.equal(plan(jobs).ok, false);
  }
});
