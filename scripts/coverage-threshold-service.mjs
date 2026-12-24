const METRICS = ["Line", "Branch", "Function"];

export function aggregateCoverage(files = []) {
  const totals = {
    totalLineCount: 0,
    coveredLineCount: 0,
    totalBranchCount: 0,
    coveredBranchCount: 0,
    totalFunctionCount: 0,
    coveredFunctionCount: 0
  };
  for (const file of files) {
    for (const metric of METRICS) {
      totals[`total${metric}Count`] += Number(file[`total${metric}Count`] || 0);
      totals[`covered${metric}Count`] += Number(file[`covered${metric}Count`] || 0);
    }
  }
  return withCoveragePercentages(totals);
}

export function evaluateCoverageThresholds(totals, thresholds = {}) {
  return METRICS.map((metric) => {
    const key = metric.toLowerCase();
    const actual = Number(totals?.[`covered${metric}Percent`] || 0);
    const required = Number(thresholds[key] || 0);
    return { metric: key, actual, required, passed: actual >= required };
  });
}

export function isCoverageFileInDirectories(file, directories = []) {
  const normalized = String(file?.path || file?.relativePath || file?.url || "").replace(/\\/g, "/");
  return directories.some((directory) => normalized.startsWith(`${directory}/`));
}

function withCoveragePercentages(totals) {
  for (const metric of METRICS) {
    const total = totals[`total${metric}Count`];
    const covered = totals[`covered${metric}Count`];
    totals[`covered${metric}Percent`] = total ? (covered / total) * 100 : 100;
  }
  return totals;
}
