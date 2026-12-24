"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { buildSearchCacheKey, createSearchResultCache } = require("../browser-search/search-result-cache.js");

test("search result cache applies bounded LRU capacity and separate empty TTL", () => {
  let now = 0;
  const cache = createSearchResultCache({ maxEntries: 2, ttlMs: 100, emptyTtlMs: 10, now: () => now });
  cache.set("a", { value: 1 });
  cache.set("b", { value: 2 }, { empty: true });
  assert.equal(cache.get("a").value, 1);
  cache.set("c", { value: 3 });
  assert.equal(cache.get("b"), null);
  assert.equal(cache.status().evictions, 1);
  now = 101;
  assert.equal(cache.get("a"), null);
});

test("search cache keys hash query and include request dimensions", () => {
  const first = buildSearchCacheKey({ query: "Secret Company", language: "en-US", pageNo: 1 });
  const second = buildSearchCacheKey({ query: "Secret Company", language: "zh-CN", pageNo: 1 });
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, second);
  assert.equal(first.includes("Secret Company"), false);
});
