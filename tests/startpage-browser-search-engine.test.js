"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildStartpageBrowserSearchUrl,
  createStartpageBrowserSearchEngine,
  normalizeStartpageResults
} = require("../browser-search/startpage-browser-search-engine.js");

test("Startpage browser search URL carries language and pagination", () => {
  const english = new URL(buildStartpageBrowserSearchUrl({ query: "Omen AI", language: "en-US", pageNo: 2 }));
  assert.equal(english.origin, "https://www.startpage.com");
  assert.equal(english.pathname, "/sp/search");
  assert.equal(english.searchParams.get("query"), "Omen AI");
  assert.equal(english.searchParams.get("language"), "english");
  assert.equal(english.searchParams.get("page"), "2");
  const chinese = new URL(buildStartpageBrowserSearchUrl({ query: "人工智能融资", language: "zh-CN" }));
  assert.equal(chinese.searchParams.get("language"), "simplified-chinese");
});

test("Startpage browser engine extracts normalized web results", async () => {
  const captured = {};
  const engine = createStartpageBrowserSearchEngine({
    browserRuntime: {
      withPage: async (run, options) => {
        captured.context = options.contextOptions;
        return run({
          setDefaultTimeout: (value) => { captured.timeout = value; },
          goto: async (url) => { captured.url = url; return { status: () => 200 }; },
          waitForSelector: async (selector) => { captured.selector = selector; },
          evaluate: async () => ({
            title: "Startpage Search Results",
            searchUrl: "https://www.startpage.com/sp/search?query=Omen+AI",
            suggestions: ["Omen AI funding"],
            results: [{ url: "https://example.com/story?utm_source=startpage", title: " Story ", content: " Result text " }]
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
  assert.match(captured.selector, /gl-title-link/);
  assert.equal(new URL(captured.url).hostname, "www.startpage.com");
  assert.equal(result.results[0].engine, "startpage");
  assert.equal(result.results[0].type, "web");
  assert.deepEqual(result.suggestions, ["Omen AI funding"]);
});

test("Startpage browser engine rejects unsupported news searches", async () => {
  const engine = createStartpageBrowserSearchEngine({
    browserRuntime: {
      withPage: async () => { throw new Error("must not open a browser"); }
    },
    maxAttempts: 1
  });
  assert.deepEqual(engine.supportedCategories, ["general"]);
  await assert.rejects(() => engine.search({ query: "Omen AI", category: "news" }), /does not support category/);
});

test("Startpage result normalizer removes search-owned pages", () => {
  const results = normalizeStartpageResults([
    { url: "https://example.com/report", title: "Report" },
    { url: "https://www.startpage.com/privacy", title: "Noise" }
  ], "https://www.startpage.com/sp/search?query=x");
  assert.deepEqual(results.map((item) => item.url), ["https://example.com/report"]);
});
