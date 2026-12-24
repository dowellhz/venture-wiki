const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

function readRepoFile(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("ingest-service is a thin public composition layer", () => {
  const source = readRepoFile("ingest/ingest-service.js");
  const lines = source.trimEnd().split("\n");

  assert.ok(lines.length <= 500, `ingest-service.js should stay below 500 lines, found ${lines.length}`);
  assert.match(source, /createIngestService/);
  assert.doesNotMatch(source, /function analyzeMaterialLocally/);
  assert.doesNotMatch(source, /function syncCompanySectionsFromIntroData/);
  assert.doesNotMatch(source, /function extractMetricBeforeLabel/);
  assert.doesNotMatch(source, /function normalizeMetricValue/);
});

test("ingest abstractions are split into independently importable modules", () => {
  const localAnalyzer = require("../ingest/local-analyzer.js");
  const sectionSync = require("../company/ingest/company-section-sync.js");
  const metricsExtractor = require("../company/ingest/company-source-metrics-extractor.js");
  const ingestUtils = require("../ingest/ingest-utils.js");

  assert.equal(typeof localAnalyzer.analyzeMaterialLocally, "function");
  assert.equal(typeof localAnalyzer.normalizeAnalysisResult, "function");
  assert.equal(typeof sectionSync.syncCompanySectionsFromIntroData, "function");
  assert.equal(typeof metricsExtractor.extractMetricBeforeLabel, "function");
  assert.equal(typeof metricsExtractor.normalizeMetricValue, "function");
  assert.equal(typeof ingestUtils.normalizeLookupName, "function");
});

test("local analyzer depends on section sync instead of carrying section sync implementation", () => {
  const source = readRepoFile("ingest/local-analyzer.js");

  assert.match(source, /company\/public\.js/);
  assert.doesNotMatch(source, /function syncCompanySectionsFromIntroData/);
  assert.doesNotMatch(source, /function normalizeMetricValue/);
});
