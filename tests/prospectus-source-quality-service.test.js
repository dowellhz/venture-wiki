"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  enrichProspectusSourceQuality
} = require("../industry-prospectus/prospectus-source-quality-service.js");
const {
  dedupeExternalSources
} = require("../industry-prospectus/prospectus-external-research-service.js");

test("prospectus source quality distinguishes regulator-hosted filings from company-controlled profiles", () => {
  const filing = enrichProspectusSourceQuality({
    url: "https://www.sse.com.cn/disclosure/filing.pdf",
    artifactType: "filing"
  });
  const profile = enrichProspectusSourceQuality({
    url: "https://example-company.com/history",
    artifactType: "official_profile"
  });

  assert.equal(filing.sourceTier, "A");
  assert.equal(filing.independence, "company");
  assert.equal(profile.sourceTier, "C");
  assert.equal(profile.independence, "company");
});

test("prospectus external source retention prioritizes authoritative tiers before search confidence", () => {
  const retained = dedupeExternalSources([
    { url: "https://media.example.com/story", confidence: 0.99 },
    { url: "https://www.szse.cn/disclosure.pdf", confidence: 0.3, artifactType: "filing" },
    { url: "https://company.example.com/history", confidence: 0.8, artifactType: "official_profile" }
  ], 2);

  assert.deepEqual(retained.map((item) => item.url), [
    "https://www.szse.cn/disclosure.pdf",
    "https://company.example.com/history"
  ]);
});
