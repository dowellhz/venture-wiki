"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildPublicPages,
  formatExternalSources,
  normalizeExternalReferenceSources
} = require("../industry-prospectus/prospectus-external-source-format-service.js");

test("formatExternalSources exposes evidence use policy without requiring multiple sources", () => {
  const output = formatExternalSources([{
    title: "公司官网历程",
    url: "https://example.com/history",
    sourceTier: "D",
    independence: "first_party",
    snippet: "公司在 2024 年推出新产品。",
    evidencePolicy: {
      riskLevel: "low",
      requiresStrongEvidenceForConclusion: false
    }
  }]);

  assert.match(output, /\[W1\]/);
  assert.match(output, /单一来源可用/);
  assert.match(output, /可用于补充正文/);
});

test("normalizeExternalReferenceSources retains provenance metadata", () => {
  const rows = normalizeExternalReferenceSources([{
    title: "行业资料",
    url: "https://example.com/industry",
    snippet: "市场背景",
    sourceTier: "C",
    independence: "independent",
    coverageKeys: ["industry_market"],
    evidencePolicy: { riskLevel: "medium" }
  }]);

  assert.deepEqual(rows[0], {
    citationId: "W1",
    title: "行业资料",
    url: "https://example.com/industry",
    searchSummary: "市场背景",
    sourceTier: "C",
    independence: "independent",
    evidencePolicy: { riskLevel: "medium" },
    lanes: [],
    sections: [],
    coverageKeys: ["industry_market"],
    artifactTypes: []
  });
});

test("buildPublicPages deduplicates prospectus and external URLs", () => {
  const pages = buildPublicPages({
    originalUrl: "https://example.com/prospectus.pdf",
    resolvedUrl: "https://example.com/prospectus.pdf"
  }, [{
    title: "重复招股书链接",
    url: "https://example.com/prospectus.pdf"
  }, {
    title: "外部补证",
    url: "https://example.com/source"
  }]);

  assert.equal(pages.length, 2);
  assert.deepEqual(pages.map((row) => row.url), [
    "https://example.com/prospectus.pdf",
    "https://example.com/source"
  ]);
});
