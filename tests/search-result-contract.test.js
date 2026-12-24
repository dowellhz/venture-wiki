"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { normalizeSearchResult } = require("../browser-search/search-result-contract.js");

test("search result contract defaults web/news type without semantic inference", () => {
  assert.equal(normalizeSearchResult({ category: "general", title: "Research paper PDF" }).type, "web");
  assert.equal(normalizeSearchResult({ category: "news" }).type, "news");
  assert.equal(normalizeSearchResult({ type: "paper", category: "general" }).type, "paper");
  assert.equal(normalizeSearchResult({ type: "unknown", category: "general" }).type, "web");
});

test("search result contract bounds optional structured metadata", () => {
  const result = normalizeSearchResult({
    thumbnail: "javascript:alert(1)",
    doi: "https://doi.org/10.1234/example.1",
    metadata: { publisher: "Example", citations: 3, nested: { unsafe: true } }
  });
  assert.equal(result.thumbnail, "");
  assert.equal(result.doi, "10.1234/example.1");
  assert.deepEqual(result.metadata, { publisher: "Example", citations: 3 });
});
