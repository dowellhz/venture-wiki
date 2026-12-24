"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..");
const identityConsumers = [
  "company/company-funding-prepublication-review-service.js",
  "company/ingest-candidate-contract.js",
  "crawler/page-access-fallback-service.js",
  "qa/context-rank-fusion.js",
  "radar-company/financing-discovery-source-utils.js",
  "radar-company/financing-draft-provenance-service.js",
  "source-processing/source-processing-state.js",
  "us-company/candidate-utils.js",
  "us-company/enrichment/funding-event-builder.js",
  "us-company/enrichment/source-relevance-service.js",
  "us-company/existing-company-funding-update-service.js",
  "us-company/field-evidence-arbitration-service.js",
  "us-company/funding/funding-participant-review-service.js",
  "us-company/ingest-service.js",
  "us-company/profile-source-refresh-service.js",
  "us-company/source-acquisition-service.js",
  "us-company/source-correction-exclusion-service.js",
  "us-company/source-correction-planner-service.js",
  "us-company/source-supplement-artifacts.js",
  "weekly-financing/common-utils.js"
];

test("source identity consumers use the shared authoritative contract", () => {
  for (const file of identityConsumers) {
    const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
    assert.match(source, /shared\/source-url-identity\.js/, `${file} must use shared/source-url-identity.js`);
    assert.doesNotMatch(
      source,
      /url\.toString\(\)\.replace\([^\n]+\)\.toLowerCase\(\)/,
      `${file} must not restore a local URL identity implementation`
    );
  }
});

test("search result URL compatibility delegates to source identity", () => {
  const source = fs.readFileSync(path.join(repoRoot, "shared/search-result-url.js"), "utf8");
  assert.match(source, /canonicalizeSourceUrl/);
  assert.doesNotMatch(source, /function isTrackingParameter\s*\(/);
});
