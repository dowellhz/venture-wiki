"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyResearchSourceScopeService
} = require("../company/research/company-research-source-scope-service.js");

test("company research source scope collects canonical URLs from existing structured material", () => {
  const service = createCompanyResearchSourceScopeService();
  const material = {
    text: "正文里的 https://text.example/mention 不应被当成已保存来源",
    sources: [{
      url: "https://EXAMPLE.com/report/?utm_source=test#part"
    }],
    existingEntry: {
      fieldEvidence: [{
        sources: [{
          sourceUrl: "https://example.com/report"
        }, {
          originalPath: "https://news.example.com/funding?b=2&a=1"
        }]
      }]
    },
    publicPages: [{
      canonicalUrl: "https://official.example.com/about/"
    }]
  };

  assert.deepEqual(service.collectExcludedUrls(material, {
    excludedUrls: ["https://context.example.com/already"]
  }), [
    "https://context.example.com/already",
    "https://example.com/report",
    "https://news.example.com/funding?a=1&b=2",
    "https://official.example.com/about"
  ]);
});

test("company research source scope tolerates cyclic metadata and caps collected URLs", () => {
  const service = createCompanyResearchSourceScopeService({ maxUrls: 2 });
  const source = { url: "https://example.com/one" };
  source.self = source;
  const urls = service.collectExcludedUrls({
    sources: [
      source,
      { url: "https://example.com/two" },
      { url: "https://example.com/three" }
    ]
  });
  assert.deepEqual(urls, [
    "https://example.com/one",
    "https://example.com/two"
  ]);
});
