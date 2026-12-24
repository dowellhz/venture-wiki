const assert = require("node:assert/strict");
const test = require("node:test");
const { SearchProvider } = require("../crawler/providers/search-provider.js");
const { BochaProvider, createBochaProvider } = require("../crawler/providers/bocha-provider.js");
const { ChromiumSearchProvider, createChromiumSearchProvider } = require("../crawler/providers/chromium-search-provider.js");
const { BingDirectProvider, createBingDirectProvider } = require("../crawler/providers/bing-direct-provider.js");

test("SearchProvider is abstract", () => {
  assert.throws(() => new SearchProvider({ name: "raw" }), /abstract/);
});

test("crawler search providers extend SearchProvider", () => {
  assert.equal(createChromiumSearchProvider() instanceof SearchProvider, true);
  assert.equal(createChromiumSearchProvider() instanceof ChromiumSearchProvider, true);
  assert.equal(createBochaProvider() instanceof SearchProvider, true);
  assert.equal(createBochaProvider() instanceof BochaProvider, true);
  assert.equal(createBingDirectProvider({ searchService: {} }) instanceof SearchProvider, true);
  assert.equal(createBingDirectProvider({ searchService: {} }) instanceof BingDirectProvider, true);
});

test("BingDirectProvider adapts configured search service", async () => {
  const provider = createBingDirectProvider({
    searchService: {
      shouldUseConfiguredSearch: (config) => config.scope === "us_company_radar",
      fetchConfiguredSearchPages: async (subject, queries, _context, config) => [{
        url: "https://example.com/funding",
        title: subject,
        query: queries[0].query,
        scope: config.scope
      }],
      isSearchNoise: (page) => page.url.includes("noise")
    }
  });

  const pages = await provider.fetchConfiguredSearchPages("Example AI", [
    { key: "funding", query: "Example AI funding" }
  ], {}, { scope: "us_company_radar" });

  assert.equal(provider.shouldUseConfiguredSearch({ scope: "us_company_radar" }), true);
  assert.equal(provider.shouldUseConfiguredSearch({ scope: "cn_company" }), false);
  assert.equal(provider.isSearchNoise({ url: "https://example.com/noise" }), true);
  assert.deepEqual(pages.map((page) => page.url), ["https://example.com/funding"]);
});
