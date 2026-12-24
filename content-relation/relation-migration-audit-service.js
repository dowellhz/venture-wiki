"use strict";

function createRelationMigrationAuditService({ repository } = {}) {
  async function inspect(options = {}) {
    const metrics = await repository.readMigrationMetrics();
    return buildMigrationReport(metrics, options);
  }
  return { inspect };
}

function buildMigrationReport(metrics = {}, options = {}) {
  const minimumReportCoverage = boundedRate(options.minimumReportCoverage, 0.95);
  const minimumEvidenceCoverage = boundedRate(options.minimumEvidenceCoverage, 0.95);
  const minimumEntryProjectionCoverage = boundedRate(options.minimumEntryProjectionCoverage, 0.95);
  const minimumUsFundingModelCoverage = boundedRate(options.minimumUsFundingModelCoverage, 0.95);
  const reportCoverage = ratio(metrics.matchedReportCount, metrics.legacyReportCount);
  const evidenceCoverage = ratio(metrics.evidenceCoveredAssertionCount, metrics.activeAssertionCount);
  const entryProjectionCoverage = ratio(metrics.projectedEntryCount, metrics.relationEntryCount);
  const usFundingModelCoverage = ratio(metrics.canonicalFundingCompanyCount, metrics.usCompanyCount);
  const usRelationProjectionCoverage = ratio(metrics.projectedUsCompanyCount, metrics.usCompanyCount);
  const legacyNodeCount = Number(metrics.legacyNodeCount || 0);
  const legacyEdgeCount = Number(metrics.legacyEdgeCount || 0);
  const relationNodeCount = Number(metrics.relationNodeCount || 0);
  const activeAssertionCount = Number(metrics.activeAssertionCount || 0);
  const gates = {
    canonicalUnique: Number(metrics.duplicateCanonicalRefCount || 0) === 0,
    relationNodesPresent: legacyNodeCount === 0 || relationNodeCount > 0,
    relationAssertionsPresent: legacyEdgeCount === 0 || activeAssertionCount > 0,
    reportCoverage: reportCoverage >= minimumReportCoverage,
    evidenceCoverage: evidenceCoverage >= minimumEvidenceCoverage,
    entryProjectionCoverage: entryProjectionCoverage >= minimumEntryProjectionCoverage,
    usFundingModelCoverage: usFundingModelCoverage >= minimumUsFundingModelCoverage,
    usRelationProjectionCoverage: usRelationProjectionCoverage >= minimumUsFundingModelCoverage,
    legacyWriteQuiet: Number(metrics.legacyWritesLast24h || 0) === 0
  };
  return {
    ok: true,
    readyToStopLegacyWrites: Object.values(gates).every(Boolean),
    thresholds: {
      minimumReportCoverage,
      minimumEvidenceCoverage,
      minimumEntryProjectionCoverage,
      minimumUsFundingModelCoverage
    },
    coverage: {
      reportCoverage,
      evidenceCoverage,
      entryProjectionCoverage,
      usFundingModelCoverage,
      usRelationProjectionCoverage
    },
    gates,
    metrics: normalizeMetrics(metrics)
  };
}

function normalizeMetrics(metrics) {
  return Object.fromEntries(Object.entries(metrics || {}).map(([key, value]) => [
    key,
    Number(value || 0)
  ]));
}

function ratio(numerator, denominator) {
  const total = Number(denominator || 0);
  if (total <= 0) return 1;
  return Number((Number(numerator || 0) / total).toFixed(4));
}

function boundedRate(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(number, 1)) : fallback;
}

module.exports = {
  buildMigrationReport,
  createRelationMigrationAuditService
};
