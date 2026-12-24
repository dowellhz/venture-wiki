"use strict";

function buildProspectusQualityMetrics({ generation = {}, contractAssembly = null, repairAttemptCount = 0, repairProducedOutput = false, qualityPassed = false, claimIsolation = null, reviewDisposition = {} } = {}) {
  const reportContract = contractAssembly || generation.reportContract || {};
  const insertedBlockCount = reportContract.insertedBlocks?.length || 0;
  const normalizedBlockCount = reportContract.normalizedBlocks?.length || 0;
  const contractFindingCount = reportContract.findingCodes?.length || reportContract.findings?.length || 0;
  const repairAttempts = Number(repairAttemptCount || 0);
  const autoAssemblyPreventedBlock = insertedBlockCount + normalizedBlockCount > 0 && !reviewDisposition.approvalBlocked;
  const repairSucceeded = repairAttempts > 0 && Boolean(qualityPassed);
  return {
    insertedBlockCount,
    normalizedBlockCount,
    contractFindingCount,
    autoAssemblyApplied: insertedBlockCount + normalizedBlockCount > 0,
    autoAssemblyPreventedBlock,
    falseBlockPreventionCount: autoAssemblyPreventedBlock ? 1 : 0,
    repairAttemptCount: repairAttempts,
    repairProducedOutput: Boolean(repairProducedOutput),
    repairSucceeded,
    repairSuccessCount: repairSucceeded ? 1 : 0,
    repairSuccessRate: repairAttempts > 0 ? (repairSucceeded ? 1 : 0) : null,
    isolatedFindingCount: Number(claimIsolation?.isolatedFindingCount || 0),
    finalSeverity: reviewDisposition.qualityDecision?.severity || "ready",
    fatalFindingCount: Number(reviewDisposition.qualityDecision?.counts?.fatal || 0),
    warningFindingCount: Number(reviewDisposition.qualityDecision?.counts?.warning || 0),
    approvalBlocked: Boolean(reviewDisposition.approvalBlocked)
  };
}

module.exports = { buildProspectusQualityMetrics };
