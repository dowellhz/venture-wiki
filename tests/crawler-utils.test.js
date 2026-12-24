"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildRawCompanyFallbackQueries,
  dedupePages,
  filterExcludedSearchPages,
  focusCompanySearchQueries,
  normalizeUrlDedupKey
} = require("../crawler/crawler-utils.js");

test("company search quotes the full subject to reduce ambiguous brand results", () => {
  assert.deepEqual(focusCompanySearchQueries("可灵 AI", [{
    key: "competition",
    query: "可灵 AI 爱诗科技 生数科技 竞争对手"
  }]), [{
    key: "competition",
    query: "\"可灵 AI\" 爱诗科技 生数科技 竞争对手"
  }]);
});

test("company search prefixes the exact subject when an AI query omitted it", () => {
  assert.deepEqual(focusCompanySearchQueries("无尽方舟", [{
    key: "business",
    query: "抗衰老药物 商业模式"
  }]), [{
    key: "business",
    query: "\"无尽方舟\" 抗衰老药物 商业模式"
  }]);
});

test("crawler URL identity removes tracking parameters before dedupe and exclusion", () => {
  assert.equal(
    normalizeUrlDedupKey("https://EXAMPLE.com/report/?utm_source=x&b=2&a=1#top"),
    "https://example.com/report?a=1&b=2"
  );
  const filtered = filterExcludedSearchPages([
    { url: "https://example.com/report?utm_campaign=newsletter" },
    { url: "https://example.com/new" }
  ], ["https://EXAMPLE.com/report/#saved"]);

  assert.deepEqual(filtered.pages, [{ url: "https://example.com/new" }]);
  assert.equal(filtered.excludedCount, 1);
});

test("company-name fallback queries retain the requested field coverage metadata", () => {
  const fallbacks = buildRawCompanyFallbackQueries("辰显光电", [{
    queryId: "leadership",
    researchGroup: "leadership",
    query: "辰显光电 CEO 创始人",
    intendedFields: ["CEO", "创始团队"]
  }, {
    queryId: "financing",
    researchGroup: "financing",
    query: "辰显光电 融资历史",
    intendedFields: ["本轮融资", "融资历史"]
  }]);

  assert.ok(fallbacks.length > 0);
  assert.deepEqual(fallbacks[0].fallbackForQueryIds, ["leadership", "financing"]);
  assert.deepEqual(fallbacks[0].intendedFields, ["CEO", "创始团队", "本轮融资", "融资历史"]);
});

test("URL dedupe merges query ids and intended fields instead of dropping later intent", () => {
  const pages = dedupePages([{
    url: "https://example.com/company?utm_source=one",
    queryId: "leadership",
    queryKey: "leadership_query",
    intendedFields: ["CEO"],
    searchSummary: "search hint"
  }, {
    url: "https://EXAMPLE.com/company",
    queryId: "financing",
    queryKey: "financing_query",
    intendedFields: ["融资历史"],
    rawText: "hydrated company source"
  }]);

  assert.equal(pages.length, 1);
  assert.equal(pages[0].rawText, "hydrated company source");
  assert.deepEqual(pages[0].queryIds, ["leadership", "financing"]);
  assert.deepEqual(pages[0].queryKeys, ["leadership_query", "financing_query"]);
  assert.deepEqual(pages[0].intendedFields, ["CEO", "融资历史"]);
});
