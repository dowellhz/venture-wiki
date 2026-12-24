"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  evaluateStateStorageRisk,
  planObjectRetention
} = require("../ops/state-storage-risk-service.js");

test("state storage risk reports configurable capacity watermarks", () => {
  const result = evaluateStateStorageRisk({
    filesystem: { dataBytes: 120, objectsBytes: 40 },
    state: { fileBytes: 20 },
    thresholds: { dataBytes: 100, objectsBytes: 50, stateFileBytes: 10 }
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.warnings.map((item) => item.key), ["dataBytes", "stateFileBytes"]);
});

test("object retention plan only reports old unreferenced object files", () => {
  const plan = planObjectRetention({
    state: { entries: [{ companyIntroRef: "objects/entries/e1/companyIntro.md" }] },
    nowMs: 1000,
    minAgeMs: 100,
    files: [
      { path: "objects/entries/e1/companyIntro.md", bytes: 10, modifiedAtMs: 1 },
      { path: "objects/entries/e2/companyIntro.md", bytes: 20, modifiedAtMs: 1 },
      { path: "objects/entries/e3/companyIntro.md", bytes: 30, modifiedAtMs: 950 }
    ]
  });
  assert.equal(plan.mode, "dry-run");
  assert.equal(plan.referenceScope, "state_snapshot");
  assert.equal(plan.deletionAuthorized, false);
  assert.equal(plan.orphanedFiles, 1);
  assert.deepEqual(plan.candidates, [{ path: "objects/entries/e2/companyIntro.md", bytes: 20 }]);
});
