#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import cliOutput from "../shared/cli-output.js";
import { buildDependencyGraph } from "./dependency-graph.mjs";

const require = createRequire(import.meta.url);
const {
  analyzeDomainBoundaries,
  formatDomainBoundarySummary
} = require("./domain-boundary-analysis.js");
const ROOT = process.cwd();
const manifest = readJson("docs/architecture/domain-boundaries.json");
const baseline = readJson(manifest.dependencyAudit.baselineFile);
const graph = await buildDependencyGraph(ROOT);
const report = analyzeDomainBoundaries({ dependencyObject: graph.obj(), manifest, baseline });

if (process.argv.includes("--json")) {
  cliOutput.writeStdout(JSON.stringify({
    metrics: report.metrics,
    bidirectionalPairs: report.bidirectionalPairs,
    pairCounts: report.pairCounts,
    publicEdges: report.publicEdges,
    added: report.added,
    removed: report.removed,
    failures: report.failures
  }, null, 2));
} else {
  cliOutput.writeStdout(formatDomainBoundarySummary(report));
}

if (report.failures.length) {
  if (!process.argv.includes("--json")) cliOutput.writeStderr(report.failures.join("\n"));
  process.exitCode = 1;
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8"));
}
