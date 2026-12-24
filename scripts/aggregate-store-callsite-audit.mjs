import fs from "node:fs";
import path from "node:path";
import cliOutput from "../shared/cli-output.js";
import callsiteAnalysis from "./aggregate-store-callsite-analysis.js";
import { buildDependencyGraph } from "./dependency-graph.mjs";

const { writeStdout, writeStderr } = cliOutput;
const { analyzeAggregateStoreCallsites, formatAggregateStoreCallsiteSummary } = callsiteAnalysis;
const root = process.cwd();
const baseline = JSON.parse(fs.readFileSync(
  path.join(root, "tests/aggregate-store-callsites.baseline.json"),
  "utf8"
));
const graph = await buildDependencyGraph(root);
const report = analyzeAggregateStoreCallsites({ dependencyObject: graph.obj(), baseline });

writeStdout(formatAggregateStoreCallsiteSummary(report));
if (report.failures.length) {
  writeStderr(report.failures.join("\n"));
  process.exitCode = 1;
}
