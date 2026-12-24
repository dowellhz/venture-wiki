"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { GIB, evaluateDeploymentDiskRisk } = require("../ops/deployment-disk-risk.js");

test("deployment disk risk accounts for the projected backup size", () => {
  const result = evaluateDeploymentDiskRisk({
    totalBytes: 100 * GIB,
    availableBytes: 25 * GIB,
    expectedBackupBytes: 6 * GIB
  });

  assert.equal(result.ok, true);
  assert.equal(result.level, "critical");
  assert.equal(result.blocked, false);
  assert.equal(result.projectedUsedPercent, 81);
});

test("deployment disk risk blocks at the usage watermark", () => {
  const result = evaluateDeploymentDiskRisk({
    totalBytes: 100 * GIB,
    availableBytes: 20 * GIB,
    expectedBackupBytes: 5 * GIB
  });

  assert.equal(result.blocked, true);
  assert.match(result.reasons.join(" "), /block_percent/);
});

test("deployment disk risk blocks below the minimum projected free space", () => {
  const result = evaluateDeploymentDiskRisk({
    totalBytes: 200 * GIB,
    availableBytes: 6 * GIB,
    expectedBackupBytes: 2 * GIB
  });

  assert.equal(result.blocked, true);
  assert.match(result.reasons.join(" "), /below_minimum/);
});

test("deployment disk risk rejects invalid capacity snapshots", () => {
  const result = evaluateDeploymentDiskRisk({ totalBytes: 0, availableBytes: 0 });
  assert.equal(result.ok, false);
});
