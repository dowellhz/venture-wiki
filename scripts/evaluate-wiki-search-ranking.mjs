import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createWikiSearchService } = require("../entry/wiki-search-service.js");
const fixtureUrl = new URL("../tests/fixtures/wiki-search-ranking-benchmark.json", import.meta.url);
const benchmark = JSON.parse(readFileSync(fixtureUrl, "utf8"));
const results = [];

for (const fixture of benchmark.cases || []) {
  const service = createFixtureService(fixture);
  const result = await service.searchWikiEntries({
    query: fixture.query,
    limit: fixture.limit
  });
  const after = result.results.map((item) => ({
    title: item.title,
    methods: item.retrievalMethods,
    score: Number(Number(item.score || 0).toFixed(6))
  }));
  const actualOrder = after.map((item) => item.title);
  results.push({
    id: fixture.id,
    query: fixture.query,
    passed: JSON.stringify(actualOrder) === JSON.stringify(fixture.expectedOrder),
    before: fixture.before,
    after,
    expectedOrder: fixture.expectedOrder
  });
}

const report = {
  ok: results.every((item) => item.passed),
  baselineCommit: benchmark.baselineCommit,
  capturedAt: benchmark.capturedAt,
  results
};

if (process.argv.includes("--json")) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else {
  process.stdout.write(renderTextReport(report));
}
if (!report.ok) process.exitCode = 1;

function createFixtureService(fixture) {
  return createWikiSearchService({
    postgresWikiStore: {
      searchEntriesByText: async () => fixture.textEntries,
      readUsCompanyRecords: async () => fixture.usRecords,
      readEntriesByNames: async () => fixture.hydratedEntries,
      readSourcesByIds: async () => []
    },
    embeddingService: {
      embedTexts: async () => [[1, 0]]
    },
    vectorStore: {
      isEnabled: () => true,
      search: async () => fixture.vectorRows
    }
  });
}

function renderTextReport(report) {
  const lines = [
    "Wiki Search Ranking Comparison",
    "==============================",
    `Baseline: ${report.baselineCommit} (${report.capturedAt})`,
    ""
  ];
  for (const result of report.results) {
    lines.push(`${result.passed ? "PASS" : "FAIL"} ${result.id} — ${result.query}`);
    lines.push(`  before: ${formatBefore(result.before)}`);
    lines.push(`  after:  ${result.after.map((item) => `${item.title} [${item.methods.join("+")}]`).join(" > ")}`);
  }
  lines.push("", `Summary: ${report.results.filter((item) => item.passed).length}/${report.results.length} cases passed`);
  return `${lines.join("\n")}\n`;
}

function formatBefore(items = []) {
  return items.map((item) => `${item.title} [${item.method}:${item.score}]`).join(" > ");
}
