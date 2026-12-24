"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("US admin application service does not construct external collaborators", () => {
  const source = readFileSync(path.join(__dirname, "..", "us-company", "admin-service.js"), "utf8");
  for (const factory of [
    "createUsCompanyDiscoveryService",
    "createUsCompanyEnrichmentService",
    "createUsCompanyComplexProfileService",
    "createUsCompanyManualEvidenceUrlService",
    "createUsCompanyProfileSourceRefreshService",
    "createUsCompanyProfileSourceCompletionService"
  ]) {
    assert.doesNotMatch(source, new RegExp(`\\b${factory}\\b`));
  }
});

test("US profile source refresh depends on the overseas search port", () => {
  const source = readFileSync(
    path.join(__dirname, "..", "us-company", "profile-source-refresh-service.js"),
    "utf8"
  );
  assert.match(source, /searchPort\.search/);
  for (const forbidden of [
    "createCrawlerService",
    "createCrawlerPageRuntime",
    "createStructuredJsonModelService",
    "createUsCompanySearchService",
    "getRuntimeEnvValue"
  ]) {
    assert.doesNotMatch(source, new RegExp(`\\b${forbidden}\\b`));
  }
});

test("US radar worker delegates overseas search infrastructure to the crawler adapter", () => {
  const source = readFileSync(
    path.join(__dirname, "..", "scripts", "us-company-radar-worker-runtime.mjs"),
    "utf8"
  );
  assert.match(source, /createUsCompanyRadarSearchPort/);
  for (const forbidden of [
    "createCrawlerService",
    "createCrawlerPageRuntime",
    "createStructuredJsonModelService",
    "createUsCompanySearchService",
    "getCrawlerRuntime"
  ]) {
    assert.doesNotMatch(source, new RegExp(`\\b${forbidden}\\b`));
  }
});

test("US radar discovery and enrichment depend on the narrow search port", () => {
  for (const relativePath of [
    ["us-company", "discovery-service.js"],
    ["us-company", "admin-scan-config-service.js"],
    ["us-company", "enrichment-service.js"],
    ["us-company", "enrichment", "enrichment-search-analysis-service.js"],
    ["us-company", "enrichment", "canonical-search-supplement-service.js"]
  ]) {
    const source = readFileSync(path.join(__dirname, "..", ...relativePath), "utf8");
    assert.match(source, /searchPort/);
    assert.doesNotMatch(source, /crawlerService/);
    assert.doesNotMatch(source, /fetchConfiguredSearchInfo/);
  }
});
