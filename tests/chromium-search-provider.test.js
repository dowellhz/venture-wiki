const assert = require("node:assert/strict");
const test = require("node:test");

const {
  crawlerSearchProviderName,
  createCrawlerSearchProviders,
  isCrawlerSearchProviderEnabled
} = require("../crawler/providers/search-provider-registry.js");
const {
  buildSearchUrl,
  createChromiumSearchProvider,
  normalizeChromiumSearchPayload
} = require("../crawler/providers/chromium-search-provider.js");

test("crawler registry always selects Chromium Search", () => {
  const chromium = createCrawlerSearchProviders({
    config: { provider: "chromium", chromiumSearchBaseUrl: "http://127.0.0.1:8090" },
    defaultSearchTimeoutMs: 1000,
    resultLimit: 4
  });
  assert.equal(chromium[0].name, "chromium-search");
  assert.equal(chromium[0].label, "Chromium Search");
  assert.equal(chromium[0].baseUrl, "http://127.0.0.1:8090");
  assert.equal(crawlerSearchProviderName({}), "chromium");
  assert.equal(isCrawlerSearchProviderEnabled({ provider: "chromium", chromiumSearchEnabled: "0" }), false);
});

test("Chromium Search provider builds its JSON endpoint", () => {
  const url = new URL(buildSearchUrl("http://127.0.0.1:8090/", "星辰天合 融资", 5));
  assert.equal(url.origin, "http://127.0.0.1:8090");
  assert.equal(url.pathname, "/search");
  assert.equal(url.searchParams.get("q"), "星辰天合 融资");
  assert.equal(url.searchParams.get("format"), "json");
  assert.equal(url.searchParams.get("language"), "zh-CN");
  assert.equal(url.searchParams.get("pageno"), "1");
  assert.equal(url.searchParams.get("results"), "5");

  const secondPage = new URL(buildSearchUrl("http://127.0.0.1:8090/", "星辰天合 融资", 5, "zh-CN", "general", 2));
  assert.equal(secondPage.searchParams.get("pageno"), "2");
});

test("Chromium Search provider normalizes search results", () => {
  const result = normalizeChromiumSearchPayload({
    results: [{
      url: "https://example.com/news",
      title: "星辰天合融资新闻",
      content: "星辰天合完成新一轮融资。",
      engine: "bing"
    }],
    answers: ["摘要答案"]
  });
  assert.deepEqual(result.urls, ["https://example.com/news"]);
  assert.equal(result.answer, "摘要答案");
  assert.equal(result.pages[0].engine, "bing");
});

test("Chromium Search provider reports its own timeout as a retryable provider failure", async () => {
  const provider = createChromiumSearchProvider({
    baseUrl: "http://127.0.0.1:8090",
    defaultSearchTimeoutMs: 1,
    fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        const error = new Error("This operation was aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    })
  });

  await assert.rejects(provider.search("张牧涵"), (error) => (
    error.name === "SearchProviderTimeoutError"
      && error.code === "SEARCH_PROVIDER_TIMEOUT"
      && error.retryable === true
      && /timed out/.test(error.message)
  ));
});
