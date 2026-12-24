"use strict";

function createMonthlyFinancingReportInputReader({ repository } = {}) {
  assertRepository(repository);

  async function readInput() {
    const [entries, financingRadar, usCompanyRadar, usCompanies] = await Promise.all([
      repository.readEntriesByType("公司"),
      repository.readFinancingRadarState(),
      repository.readUsCompanyRadarState(),
      repository.readUsCompanyRecords()
    ]);
    const sourceIds = unique(entries.flatMap((entry) => entry?.sourceIds || []));
    const sources = sourceIds.length ? await repository.readSourcesByIds(sourceIds) : [];
    return { entries, sources, financingRadar, usCompanyRadar, usCompanies };
  }

  return { readInput };
}

function assertRepository(repository) {
  const methods = [
    "readEntriesByType", "readSourcesByIds", "readFinancingRadarState",
    "readUsCompanyRadarState", "readUsCompanyRecords"
  ];
  const missing = methods.filter((method) => typeof repository?.[method] !== "function");
  if (missing.length) throw new TypeError(`monthly financing input repository required: ${missing.join(",")}`);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

module.exports = { createMonthlyFinancingReportInputReader };
