"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("deployment disk risk check delegates measurement to an injected reader", async () => {
  const { checkDeploymentDiskRisk } = await import("../scripts/deployment-disk-risk-check.mjs");
  const result = await checkDeploymentDiskRisk({
    projectDir: "/srv/wiki",
    config: {
      warningPercent: 70,
      criticalPercent: 80,
      blockPercent: 85,
      minFreeBytes: 100,
      minBackupEstimateBytes: 50
    },
    reader: {
      read: async (options) => {
        assert.equal(options.minBackupEstimateBytes, 50);
        return { totalBytes: 1000, availableBytes: 400, expectedBackupBytes: 100 };
      }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.blocked, false);
  assert.equal(result.projectedUsedPercent, 70);
});
