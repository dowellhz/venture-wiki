import fs from "node:fs";
import path from "node:path";
import cliOutput from "../shared/cli-output.js";
import aggregateStoreAnalysis from "./aggregate-store-callsite-analysis.js";
import crosscutPatternAnalysis from "./crosscut-pattern-analysis.js";
import domainBoundaryAnalysis from "./domain-boundary-analysis.js";
import { buildDependencyGraph } from "./dependency-graph.mjs";

const { writeStdout, writeStderr } = cliOutput;
const { analyzeAggregateStoreCallsites, formatAggregateStoreCallsiteSummary } = aggregateStoreAnalysis;
const { analyzeCrosscutPatterns, formatCrosscutPatternSummary } = crosscutPatternAnalysis;
const { analyzeDomainBoundaries, formatDomainBoundarySummary } = domainBoundaryAnalysis;

const ROOT = process.cwd();
const BOUNDARY_BASELINE = JSON.parse(fs.readFileSync(
  path.join(ROOT, "tests/dependency-boundaries.baseline.json"),
  "utf8"
));
const BUSINESS_ROOTS = [
  "ai", "auth", "company", "company-similarity", "connectors", "content-relation",
  "crawler", "entry", "industry-document", "industry-paper", "industry-prospectus",
  "ingest", "legal-document", "meeting-prep", "meeting-sum", "person", "qa",
  "radar-company", "rag", "report", "source-processing", "us-company",
  "weekly-financing"
];
const DIRECT_DEPENDENCY_LIMITS = new Map([
  ["entry/entry-workflow-service.js", 15]
]);

const graph = await buildDependencyGraph(ROOT);

const circular = graph.circular();
const dependencyObject = graph.obj();
const failures = [];

if (circular.length) {
  for (const cycle of circular) {
    failures.push(`circular dependency: ${cycle.join(" -> ")}`);
  }
}

for (const [file, maxDirectDependencies] of DIRECT_DEPENDENCY_LIMITS.entries()) {
  const dependencies = dependencyObject[file] || [];
  if (dependencies.length > maxDirectDependencies) {
    failures.push(`${file}: ${dependencies.length} direct dependencies > ${maxDirectDependencies}`);
  }
}

const businessFiles = Object.keys(dependencyObject)
  .filter((file) => BUSINESS_ROOTS.some((root) => file.startsWith(`${root}/`)));
const runtimeConfigFiles = businessFiles
  .filter((file) => (dependencyObject[file] || []).includes("shared/runtime-config.js"))
  .sort();
const directProcessEnvFiles = businessFiles
  .filter((file) => /\bprocess\.env(?:\.|\[)/.test(fs.readFileSync(path.join(ROOT, file), "utf8")))
  .sort();
const postgresInfrastructureEdges = businessFiles
  .flatMap((file) => (dependencyObject[file] || [])
    .filter((dependency) => dependency.startsWith("storage/postgres/"))
    .map((dependency) => `${file} -> ${dependency}`))
  .sort();
const domainBoundaryManifest = JSON.parse(fs.readFileSync(
  path.join(ROOT, "docs/architecture/domain-boundaries.json"),
  "utf8"
));
const domainBoundaryBaseline = JSON.parse(fs.readFileSync(
  path.join(ROOT, domainBoundaryManifest.dependencyAudit.baselineFile),
  "utf8"
));
const domainBoundaryReport = analyzeDomainBoundaries({
  dependencyObject,
  manifest: domainBoundaryManifest,
  baseline: domainBoundaryBaseline
});
const aggregateStoreBaseline = JSON.parse(fs.readFileSync(
  path.join(ROOT, "tests/aggregate-store-callsites.baseline.json"),
  "utf8"
));
const aggregateStoreReport = analyzeAggregateStoreCallsites({
  dependencyObject,
  baseline: aggregateStoreBaseline
});
const crosscutBaseline = JSON.parse(fs.readFileSync(
  path.join(ROOT, "tests/crosscut-patterns.baseline.json"),
  "utf8"
));
const crosscutSources = Object.fromEntries(Object.keys(dependencyObject)
  .filter((file) => fs.existsSync(path.join(ROOT, file)))
  .map((file) => [file, fs.readFileSync(path.join(ROOT, file), "utf8")]));
const crosscutReport = analyzeCrosscutPatterns({ sources: crosscutSources, baseline: crosscutBaseline });

compareBoundaryBaseline(
  "business runtime-config imports",
  runtimeConfigFiles,
  BOUNDARY_BASELINE.runtimeConfigFiles,
  failures
);
if (directProcessEnvFiles.length) {
  failures.push([
    "business modules must receive runtime values through injected config or shared/runtime-config.js",
    ...directProcessEnvFiles.map((file) => `  ${file}`)
  ].join("\n"));
}
compareBoundaryBaseline(
  "business Postgres infrastructure imports",
  postgresInfrastructureEdges,
  BOUNDARY_BASELINE.postgresInfrastructureEdges,
  failures
);
failures.push(...domainBoundaryReport.failures);
failures.push(...aggregateStoreReport.failures);
failures.push(...crosscutReport.failures);

if (failures.length) {
  writeStderr(failures.join("\n"));
  process.exit(1);
}

writeStdout(
  `Dependency check passed: ${Object.keys(dependencyObject).length} modules, ${circular.length} cycles, `
  + `${directProcessEnvFiles.length} direct process.env reads, `
  + `${runtimeConfigFiles.length} governed runtime-config consumers, `
  + `${postgresInfrastructureEdges.length} business-to-Postgres edges.`
);
writeStdout(formatDomainBoundarySummary(domainBoundaryReport));
writeStdout(formatAggregateStoreCallsiteSummary(aggregateStoreReport));
writeStdout(formatCrosscutPatternSummary(crosscutReport));

function compareBoundaryBaseline(label, actual = [], expected = [], targetFailures = []) {
  const expectedValues = Array.isArray(expected) ? [...expected].sort() : [];
  const actualValues = [...actual].sort();
  const added = actualValues.filter((value) => !expectedValues.includes(value));
  const removed = expectedValues.filter((value) => !actualValues.includes(value));
  if (!added.length && !removed.length) return;
  targetFailures.push([
    `${label} baseline changed`,
    added.length ? `added (not allowed):\n  ${added.join("\n  ")}` : "",
    removed.length ? `removed (shrink the baseline):\n  ${removed.join("\n  ")}` : ""
  ].filter(Boolean).join("\n"));
}
