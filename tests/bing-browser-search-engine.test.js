const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildBingBrowserSearchUrl,
  createBingBrowserSearchEngine,
  normalizeBingResults
} = require("../browser-search/bing-browser-search-engine.js");

test("Bing browser search URL carries market pagination and English search mode", () => {
  const url = new URL(buildBingBrowserSearchUrl({ query: "Omen AI Series A", language: "en-US", pageNo: 2, limit: 10 }));
  assert.equal(url.origin, "https://www.bing.com");
  assert.equal(url.searchParams.get("q"), "Omen AI Series A");
  assert.equal(url.searchParams.get("mkt"), "en-US");
  assert.equal(url.searchParams.get("cc"), "US");
  assert.equal(url.searchParams.get("ensearch"), "1");
  assert.equal(url.searchParams.get("first"), "11");
});

test("Bing browser search uses web news intent for Chinese and native News for English", () => {
  const chinese = new URL(buildBingBrowserSearchUrl({ query: "人工智能融资", language: "zh-CN", category: "news" }));
  const english = new URL(buildBingBrowserSearchUrl({ query: "AI funding", language: "en-US", category: "news" }));
  assert.equal(chinese.pathname, "/search");
  assert.equal(chinese.searchParams.get("q"), "人工智能融资 新闻");
  assert.equal(english.pathname, "/news/search");
  assert.equal(english.searchParams.get("q"), "AI funding");
});

test("Bing browser engine drives an isolated Chromium page and normalizes results", async () => {
  const captured = {};
  const engine = createBingBrowserSearchEngine({
    browserRuntime: {
      withPage: async (run, options) => {
        captured.context = options.contextOptions;
        return run({
          setDefaultTimeout: (value) => { captured.timeout = value; },
          goto: async (url) => { captured.url = url; return { status: () => 200 }; },
          waitForSelector: async (selector) => { captured.selector = selector; },
          evaluate: async () => ({
            title: "Bing",
            suggestions: ["Omen AI funding"],
            results: [{ url: "https://example.com/story?utm_source=bing", title: " Story ", content: " Result text " }]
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
  assert.equal(captured.selector, "#b_results");
  assert.equal(new URL(captured.url).searchParams.get("ensearch"), "1");
  assert.deepEqual(result.suggestions, ["Omen AI funding"]);
  assert.equal(result.results[0].engine, "bing");
  assert.equal(result.results[0].title, "Story");
  assert.equal(result.results[0].type, "web");
});

test("Bing result normalizer unwraps redirects and removes search-owned pages", () => {
  const encoded = `a1${Buffer.from("https://example.com/report").toString("base64")}`;
  const results = normalizeBingResults([
    { url: `https://www.bing.com/ck/a?u=${encodeURIComponent(encoded)}`, title: "Report" },
    { url: "https://www.bing.com/images", title: "Noise" }
  ], "https://www.bing.com/search?q=x");
  assert.deepEqual(results.map((item) => item.url), ["https://example.com/report"]);
});
