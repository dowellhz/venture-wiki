"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  normalizeExternalSearchHit,
  normalizeExternalSearchQueries
} = require("../crawler/external-search-contract.js");
const {
  attachSearchQueryMetadata,
  findMatchingSearchQuery
} = require("../crawler/search-query-match-service.js");

test("external search query contract preserves research intent and routing metadata", () => {
  const [query] = normalizeExternalSearchQueries([{
    id: "funding-latest",
    group: "financing",
    section: "融资历史",
    fields: ["本轮融资", "融资历史"],
    priority: 90,
    language: "en-US",
    route: "overseas-bing",
    query: "Acme AI latest funding"
  }], { fallbackKey: "补搜", limit: 5 });

  assert.deepEqual(query, {
    id: "funding-latest",
    group: "financing",
    section: "融资历史",
    fields: ["本轮融资", "融资历史"],
    priority: 90,
    language: "en-US",
    route: "overseas-bing",
    query: "Acme AI latest funding",
    queryId: "funding-latest",
    key: "融资历史",
    researchGroup: "financing",
    intendedFields: ["本轮融资", "融资历史"],
    providerRoute: "overseas-bing"
  });
});

test("external search hit contract identifies hints and fetched sources", () => {
  const queryItem = {
    queryId: "business:1",
    query: "示例公司 产品",
    researchGroup: "business",
    intendedFields: ["产品服务"],
    language: "zh-CN",
    providerRoute: "cn-chromium"
  };
  const hint = normalizeExternalSearchHit({
    url: "https://EXAMPLE.com/report/?utm_source=search#top",
    title: "示例公司产品"
  }, {
    queryItem,
    provider: "Chromium Search",
    rank: 2
  });
  const source = normalizeExternalSearchHit({ ...hint, rawText: "产品正文" });

  assert.equal(hint.canonicalUrl, "https://example.com/report");
  assert.equal(hint.queryId, "business:1");
  assert.deepEqual(hint.queryIds, ["business:1"]);
  assert.deepEqual(hint.intendedFields, ["产品服务"]);
  assert.equal(hint.provider, "Chromium Search");
  assert.equal(hint.resultRank, 2);
  assert.equal(hint.evidenceState, "search_hint");
  assert.equal(source.evidenceState, "fetched_source");
});

test("search query matching tolerates focused quotes and merges intent metadata", () => {
  const queries = [{
    queryId: "leadership",
    key: "leadership",
    section: "leadership",
    query: "辰显光电 CEO 创始人",
    intendedFields: ["CEO", "创始团队"]
  }];
  const page = {
    query: "\"辰显光电\" CEO 创始人",
    intendedFields: ["公司简介"]
  };

  assert.equal(findMatchingSearchQuery(page, queries), queries[0]);
  assert.deepEqual(attachSearchQueryMetadata(page, queries).intendedFields, [
    "公司简介", "CEO", "创始团队"
  ]);
});
