"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildUsCompanyRadarSearchLimits,
  createUsCompanyRadarSearchPort,
  createUsCompanyRadarSearchPortFromCrawler
} = require("../crawler/us-company-radar-search-port.js");

test("US company radar search port is a lazy singleton with an overseas Bing identity", async () => {
  let creations = 0;
  const calls = [];
  const port = createUsCompanyRadarSearchPort({
    providerFactory: () => {
      creations += 1;
      return {
        fetchConfiguredSearchInfo: async (...args) => {
          calls.push(args);
          return { pages: [{ url: "https://overseas.example/funding" }] };
        }
      };
    }
  });

  assert.equal(creations, 0);
  assert.deepEqual({ region: port.region, provider: port.provider }, {
    region: "overseas",
    provider: "bing-direct"
  });
  await port.search("Acme", [{ key: "funding", query: "Acme funding" }]);
  await port.search("Beta", [{ key: "funding", query: "Beta funding" }]);
  assert.equal(creations, 1);
  assert.deepEqual(calls.map(([subject]) => subject), ["Acme", "Beta"]);
});

test("US company radar search limits prefer overseas radar settings", () => {
  const values = {
    CRAWLER_MAX_SEARCH_QUERIES: "4",
    CRAWLER_MAX_CANDIDATE_PAGES: "9",
    US_COMPANY_RADAR_MAX_SEARCH_QUERIES: "12",
    US_COMPANY_RADAR_MAX_HYDRATED_PAGES: "15",
    US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT: "7"
  };
  const limits = buildUsCompanyRadarSearchLimits((key) => values[key] || "");

  assert.equal(limits.maxSearchQueries, 12);
  assert.equal(limits.maxCandidatePages, 9);
  assert.equal(limits.maxHydratedPages, 15);
  assert.equal(limits.directBingResultLimit, 7);
  assert.equal(limits.searchTimeoutMs, 12000);
});

test("US company radar crawler adapter exposes only the narrow search contract", async () => {
  const calls = [];
  const port = createUsCompanyRadarSearchPortFromCrawler({
    crawlerService: {
      fetchPublicPage: async (...args) => {
        calls.push(args);
        return { text: "new financing evidence" };
      },
      fetchConfiguredSearchInfo: async (...args) => {
        calls.push(args);
        return { pages: [{ url: "https://example.test/funding" }] };
      }
    }
  });

  assert.deepEqual(Object.keys(port).sort(), ["fetchPublicPage", "provider", "region", "search"]);
  assert.equal((await port.search("Acme", [])).pages.length, 1);
  assert.equal((await port.fetchPublicPage("https://example.test/funding", { companyName: "Acme" })).text,
    "new financing evidence");
  assert.deepEqual(calls[1], ["https://example.test/funding", { companyName: "Acme" }]);
  assert.deepEqual(await createUsCompanyRadarSearchPortFromCrawler().search("Acme", []), {
    pages: [],
    urls: [],
    text: "",
    providers: []
  });
});
