"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("coverage threshold service aggregates counts before calculating percentages", async () => {
  const { aggregateCoverage } = await import("../scripts/coverage-threshold-service.mjs");
  const totals = aggregateCoverage([
    coverageFile("/repo/shared/a.js", 10, 8, 6, 5, 4, 4),
    coverageFile("/repo/shared/b.js", 30, 27, 14, 11, 6, 5)
  ]);
  assert.equal(totals.coveredLinePercent, 87.5);
  assert.equal(totals.coveredBranchPercent, 80);
  assert.equal(totals.coveredFunctionPercent, 90);
});

test("coverage threshold service selects directories and reports failed gates", async () => {
  const { evaluateCoverageThresholds, isCoverageFileInDirectories } = await import("../scripts/coverage-threshold-service.mjs");
  assert.equal(isCoverageFileInDirectories({ path: "us-company/a.js" }, ["us-company"]), true);
  assert.equal(isCoverageFileInDirectories({ path: "storage/company/a.js" }, ["company"]), false);
  assert.deepEqual(
    evaluateCoverageThresholds({ coveredLinePercent: 86, coveredBranchPercent: 79, coveredFunctionPercent: 81 }, {
      line: 85, branch: 80, function: 80
    }).map((result) => result.passed),
    [true, false, true]
  );
});

function coverageFile(path, totalLineCount, coveredLineCount, totalBranchCount, coveredBranchCount,
  totalFunctionCount, coveredFunctionCount) {
  return {
    path, totalLineCount, coveredLineCount, totalBranchCount, coveredBranchCount,
    totalFunctionCount, coveredFunctionCount
  };
}
