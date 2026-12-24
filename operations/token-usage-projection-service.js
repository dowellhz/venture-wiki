"use strict";

const { buildTokenUsageSummary } = require("../shared/token-usage-service.js");

function createTokenUsageProjectionService({
  repository = null,
  readAuditEvents = async () => []
} = {}) {
  async function getSummary(message = {}) {
    const days = normalizeDays(message.days);
    const readPeriodTotals = typeof repository?.readTokenUsagePeriodAggregates === "function"
      ? () => repository.readTokenUsagePeriodAggregates({ days })
      : null;
    const tokenAuditReader = readPeriodTotals
      ? async () => []
      : typeof repository?.readTokenUsageAuditEvents === "function"
        ? (limit) => repository.readTokenUsageAuditEvents({ days, limit })
        : readAuditEvents;
    const readGrandTotals = typeof repository?.readTokenUsageGrandTotals === "function"
      ? () => repository.readTokenUsageGrandTotals()
      : typeof repository?.readTokenUsageAuditAggregates === "function"
        ? () => repository.readTokenUsageAuditAggregates()
        : null;
    const readPeriodCoverage = typeof repository?.readTokenUsagePeriodCoverage === "function"
      ? () => repository.readTokenUsagePeriodCoverage({ days })
      : null;
    return buildTokenUsageSummary(tokenAuditReader, {
      days,
      readPeriodTotals,
      readGrandTotals,
      readPeriodCoverage
    });
  }

  return Object.freeze({ getSummary });
}

function normalizeDays(value) {
  return Math.min(365, Math.max(1, Number.parseInt(value, 10) || 7));
}

module.exports = { createTokenUsageProjectionService, normalizeDays };
