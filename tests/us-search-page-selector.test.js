"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { dedupePagesByUrl } = require("../crawler/us-search-page-selector.js");

test("US search URL dedupe retains every contributing query key", () => {
  const pages = dedupePagesByUrl([{
    url: "https://example.com/funding/?utm_source=bing",
    queryKey: "series_a",
    queryId: "series_a:1"
  }, {
    url: "https://example.com/funding",
    queryKey: "ai_funding",
    queryId: "ai_funding:2"
  }]);

  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].queryKeys, ["series_a", "ai_funding"]);
  assert.deepEqual(pages[0].queryIds, ["series_a:1", "ai_funding:2"]);
});
