"use strict";

const { Result } = require("../shared/result.js");

const GIB = 1024 ** 3;

function evaluateDeploymentDiskRisk(input = {}, options = {}) {
  const totalBytes = finiteNonNegative(input.totalBytes);
  const availableBytes = finiteNonNegative(input.availableBytes);
  const expectedBackupBytes = finiteNonNegative(input.expectedBackupBytes);
  if (totalBytes <= 0 || availableBytes > totalBytes) {
    return Result.fail("invalid disk capacity snapshot", { totalBytes, availableBytes, expectedBackupBytes });
  }
  const thresholds = normalizeThresholds(options);
  const projectedAvailableBytes = Math.max(0, availableBytes - expectedBackupBytes);
  const currentUsedPercent = percent(totalBytes - availableBytes, totalBytes);
  const projectedUsedPercent = percent(totalBytes - projectedAvailableBytes, totalBytes);
  const blocked = projectedUsedPercent >= thresholds.blockPercent
    || projectedAvailableBytes < thresholds.minFreeBytes;
  const level = blocked
    ? "blocked"
    : projectedUsedPercent >= thresholds.criticalPercent
      ? "critical"
      : projectedUsedPercent >= thresholds.warningPercent ? "warning" : "ok";
  const reasons = [];
  if (projectedUsedPercent >= thresholds.blockPercent) reasons.push("projected_usage_at_or_above_block_percent");
  if (projectedAvailableBytes < thresholds.minFreeBytes) reasons.push("projected_free_space_below_minimum");
  if (!blocked && projectedUsedPercent >= thresholds.criticalPercent) reasons.push("projected_usage_critical");
  else if (!blocked && projectedUsedPercent >= thresholds.warningPercent) reasons.push("projected_usage_warning");
  return Result.ok({
    blocked,
    level,
    reasons,
    thresholds,
    totalBytes,
    availableBytes,
    expectedBackupBytes,
    projectedAvailableBytes,
    currentUsedPercent,
    projectedUsedPercent
  });
}

function normalizeThresholds(options = {}) {
  const warningPercent = boundedPercent(options.warningPercent, 70);
  const criticalPercent = Math.max(warningPercent, boundedPercent(options.criticalPercent, 80));
  const blockPercent = Math.max(criticalPercent, boundedPercent(options.blockPercent, 85));
  return {
    warningPercent,
    criticalPercent,
    blockPercent,
    minFreeBytes: finiteNonNegative(options.minFreeBytes ?? 5 * GIB)
  };
}

function percent(value, total) {
  return Math.round((value / total) * 10000) / 100;
}

function boundedPercent(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : fallback;
}

function finiteNonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

module.exports = {
  GIB,
  evaluateDeploymentDiskRisk,
  normalizeThresholds
};
