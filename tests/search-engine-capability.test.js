"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchEngineCapabilities, supportsSearchRequest } = require("../browser-search/search-engine-capability.js");

test("search engine capabilities normalize supported request traits", () => {
  const capabilities = createSearchEngineCapabilities({
    categories: ["general", "news", "invalid"],
    paging: true,
    maxPage: 3,
    locales: true,
    safeSearch: true,
    timeRanges: ["day", "month", "invalid"]
  });
  assert.deepEqual(capabilities.categories, ["general", "news"]);
  assert.deepEqual(capabilities.timeRanges, ["day", "month"]);
  const engine = { capabilities };
  assert.equal(supportsSearchRequest(engine, { category: "news", pageNo: 3, safeSearch: 1, timeRange: "day" }), true);
  assert.equal(supportsSearchRequest(engine, { category: "news", pageNo: 4 }), false);
  assert.equal(supportsSearchRequest(engine, { category: "news", timeRange: "year" }), false);
});

test("search capability compatibility supports legacy category declarations", () => {
  const engine = { supportedCategories: ["general"] };
  assert.equal(supportsSearchRequest(engine, { category: "general" }), true);
  assert.equal(supportsSearchRequest(engine, { category: "news" }), false);
  assert.equal(supportsSearchRequest(engine, { category: "general", pageNo: 2 }), false);
});
