#!/usr/bin/env node
import { readdirSync } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import process from "node:process";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import {
  aggregateCoverage,
  evaluateCoverageThresholds,
  isCoverageFileInDirectories
} from "./coverage-threshold-service.mjs";

const CORE_DIRECTORIES = [
  "ai", "auth", "company", "entry", "ingest", "meeting-prep", "meeting-sum", "shared", "us-company"
];
const PLATFORM_DIRECTORIES = [
  ...CORE_DIRECTORIES,
  "connectors", "financing-trends", "frontend", "ops", "radar-company", "routes", "storage", "weekly-financing"
];
const THRESHOLDS = Object.freeze({
  core: { line: 85, branch: 80, function: 80 },
  platform: { line: 86, branch: 70, function: 79 }
});

const requestedTestFiles = process.argv.slice(2).filter((value) => value.endsWith(".test.js"));
const testFiles = (requestedTestFiles.length
  ? requestedTestFiles
  : readdirSync("tests").filter((file) => file.endsWith(".test.js")).map((file) => path.join("tests", file)))
  .map((file) => path.resolve(file))
  .sort();
const stream = run({
  files: testFiles,
  concurrency: true,
  coverage: true,
  coverageIncludeGlobs: PLATFORM_DIRECTORIES.map((directory) => `${directory}/**`)
});
let testFailed = false;
let coverageFailed = false;
let coverageSummary = null;
stream.on("test:fail", () => { testFailed = true; });
stream.on("test:coverage", ({ summary }) => {
  coverageSummary = summary;
  if (process.env.COVERAGE_GATE_DEBUG === "1") {
    process.stderr.write(`${JSON.stringify(summary.files?.[0] || {}, null, 2)}\n`);
  }
});
const output = stream.compose(spec());
output.pipe(process.stdout);
await once(output, "end");
coverageFailed = reportCoverageGate(coverageSummary);
if (testFailed || coverageFailed) process.exitCode = 1;

function reportCoverageGate(summary = {}) {
  const workingDirectory = summary.workingDirectory || process.cwd();
  const files = (Array.isArray(summary.files) ? summary.files : []).map((file) => ({
    ...file,
    path: path.relative(workingDirectory, file.path).split(path.sep).join("/")
  }));
  const scopes = {
    core: aggregateCoverage(files.filter((file) => isCoverageFileInDirectories(file, CORE_DIRECTORIES))),
    platform: aggregateCoverage(files.filter((file) => isCoverageFileInDirectories(file, PLATFORM_DIRECTORIES)))
  };
  let failed = false;
  process.stdout.write("\nCoverage gates (single test execution):\n");
  for (const [scope, totals] of Object.entries(scopes)) {
    const results = evaluateCoverageThresholds(totals, THRESHOLDS[scope]);
    const detail = results.map(({ metric, actual, required, passed }) => {
      if (!passed) failed = true;
      return `${metric} ${actual.toFixed(2)}%/${required}% ${passed ? "PASS" : "FAIL"}`;
    }).join(", ");
    process.stdout.write(`- ${scope}: ${detail}\n`);
  }
  if (failed) reportLargestBranchGaps(files);
  return failed;
}

function reportLargestBranchGaps(files) {
  const gaps = files
    .filter((file) => isCoverageFileInDirectories(file, CORE_DIRECTORIES))
    .map((file) => ({ path: file.path, missed: file.totalBranchCount - file.coveredBranchCount }))
    .filter((file) => file.missed > 0)
    .sort((left, right) => right.missed - left.missed)
    .slice(0, 12);
  process.stdout.write(`- core largest branch gaps: ${gaps.map((item) => `${item.path}(${item.missed})`).join(", ")}\n`);
}
