"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildBraveBrowserSearchUrl,
  createBraveBrowserSearchEngine,
  normalizeBraveResults
} = require("../browser-search/brave-browser-search-engine.js");

test("Brave browser search URL carries locale category and pagination", () => {
  const web = new URL(buildBraveBrowserSearchUrl({ query: "Omen AI", language: "en-US", pageNo: 2 }));
  assert.equal(web.origin, "https://search.brave.com");
  assert.equal(web.pathname, "/search");
  assert.equal(web.searchParams.get("country"), "us");
  assert.equal(web.searchParams.get("search_lang"), "en");
  assert.equal(web.searchParams.get("offset"), "1");
  const news = new URL(buildBraveBrowserSearchUrl({ query: "人工智能融资", language: "zh-CN", category: "news" }));
  assert.equal(news.pathname, "/news");
  assert.equal(news.searchParams.get("country"), "cn");
});

test("Brave browser engine extracts normalized Chromium results", async () => {
  const captured = {};
  const engine = createBraveBrowserSearchEngine({
    browserRuntime: {
      withPage: async (run, options) => {
        captured.context = options.contextOptions;
        return run({
          setDefaultTimeout: (value) => { captured.timeout = value; },
          goto: async (url) => { captured.url = url; return { status: () => 200 }; },
          waitForSelector: async (selector) => { captured.selector = selector; },
          evaluate: async () => ({
            title: "Omen AI - Brave Search",
            suggestions: ["Omen AI funding"],
            results: [{ url: "https://example.com/story?utm_source=brave", title: " Story ", content: " Result text ", publishedDate: "1 day ago" }]
          })
        });
      }
    },
    timeoutMs: 4321,
    maxAttempts: 1
  });
  const result = await engine.search({ query: "Omen AI", language: "en-US", limit: 5 });
  assert.equal(captured.timeout, 4321);
  assert.equal(captured.context.locale, "en-US");
  assert.equal(captured.selector, ".result-wrapper");
  assert.equal(new URL(captured.url).hostname, "search.brave.com");
  assert.equal(result.results[0].engine, "brave");
  assert.equal(result.results[0].type, "web");
  assert.deepEqual(result.suggestions, ["Omen AI funding"]);
});

test("Brave result normalizer removes search-owned pages", () => {
  const results = normalizeBraveResults([
    { url: "https://example.com/report", title: "Report" },
    { url: "https://search.brave.com/settings", title: "Noise" }
  ], "https://search.brave.com/search?q=x");
  assert.deepEqual(results.map((item) => item.url), ["https://example.com/report"]);
});
