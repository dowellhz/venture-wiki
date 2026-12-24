"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProspectusQualityMetrics } = require("../industry-prospectus/prospectus-quality-metrics-service.js");

test("quality metrics separate repair output from resolved quality", () => {
  const metrics = buildProspectusQualityMetrics({
    contractAssembly: { insertedBlocks: ["peer_matrix"], normalizedBlocks: ["evidence_gaps"], findings: [] },
    repairAttemptCount: 2,
    repairProducedOutput: true,
    qualityPassed: false,
    reviewDisposition: { approvalBlocked: false, qualityDecision: { severity: "warning", counts: { fatal: 0, warning: 2 } } }
  });

  assert.equal(metrics.autoAssemblyPreventedBlock, true);
  assert.equal(metrics.falseBlockPreventionCount, 1);
  assert.equal(metrics.repairProducedOutput, true);
  assert.equal(metrics.repairSucceeded, false);
  assert.equal(metrics.repairSuccessRate, 0);
});
