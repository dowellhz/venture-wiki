"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCrawlerSearchChannelService } = require("../crawler/crawler-search-channel-service.js");

test("crawler search channel service builds primary and fallback company channels", async () => {
  const runs = [];
  const service = createCrawlerSearchChannelService({
    failoverPolicy: {
      run: async (input) => {
        runs.push(input);
        return input;
      }
    },
    fetchProvidersQueries: async () => [],
    fetchWebSearchQueries: async () => [],
    fetchWebSearchGenericQueries: async () => [],
    fetchConfiguredSearchProviderResult: async () => ({ pages: [], failures: [] }),
    startupSiteSearchService: {
      fetchStartupSiteSearchResult: async () => ({ pages: [], failures: [] })
    },
    searchHintMatchesCompany: () => true
  });

  await service.runCompanyChannels({
    companyName: "Example AI",
    selectedQueries: [{ query: "Example AI" }],
    context: {},
    config: {},
    crawlerProviders: [{ label: "Chromium Search" }],
    webSearchEnabled: true,
    webSearchConfig: {},
    webSearchProvider: "DeepSeek WebSearch",
    startupSiteEnabled: true,
    startupSiteQueries: [],
    enabledStartupSites: [{}]
  });

  assert.deepEqual(runs[0].channels.filter(Boolean).map((channel) => channel.key), [
    "crawler",
    "web-search",
    "startup-sites"
  ]);
  assert.deepEqual(runs[0].channels.filter(Boolean).map((channel) => channel.role), [
    "primary",
    "fallback",
    "supplemental"
  ]);
});

test("crawler search channel service puts a configured provider before generic fallbacks", async () => {
  const runs = [];
  const service = createCrawlerSearchChannelService({
    failoverPolicy: {
      run: async (input) => {
        runs.push(input);
        return input;
      }
    },
    fetchProvidersQueries: async () => [],
    fetchWebSearchQueries: async () => [],
    fetchWebSearchGenericQueries: async () => [],
    fetchConfiguredSearchProviderResult: async () => ({ pages: [], failures: [] }),
    startupSiteSearchService: {
      fetchStartupSiteSearchResult: async () => ({ pages: [], failures: [] })
    },
    searchHintMatchesCompany: () => true
  });

  await service.runGenericChannels({
    subject: "Example AI",
    normalizedQueries: [{ query: "Example AI" }],
    context: {},
    config: {},
    crawlerProviders: [],
    customSearchOnly: true,
    configuredSearchProvider: "BingDirect",
    webSearchEnabled: true,
    webSearchConfig: {},
    webSearchProvider: "DeepSeek WebSearch",
    startupSiteQueries: [],
    enabledStartupSites: []
  });

  assert.deepEqual(runs[0].channels.filter(Boolean).map((channel) => channel.key), [
    "configured",
    "web-search"
  ]);
  assert.deepEqual(runs[0].channels.filter(Boolean).map((channel) => channel.role), [
    "primary",
    "fallback"
  ]);
});

test("crawler search channel service supports a configured provider for company search", async () => {
  const runs = [];
  const service = createCrawlerSearchChannelService({
    failoverPolicy: {
      run: async (input) => {
        runs.push(input);
        return input;
      }
    },
    fetchProvidersQueries: async () => [],
    fetchWebSearchQueries: async () => [],
    fetchWebSearchGenericQueries: async () => [],
    fetchConfiguredSearchProviderResult: async () => ({ pages: [], failures: [] }),
    startupSiteSearchService: {
      fetchStartupSiteSearchResult: async () => ({ pages: [], failures: [] })
    },
    searchHintMatchesCompany: () => true
  });

  await service.runCompanyChannels({
    companyName: "Example AI",
    selectedQueries: [{ query: "Example AI funding" }],
    context: {},
    config: { scope: "company_ingest_english" },
    crawlerProviders: [],
    customSearchOnly: true,
    configuredSearchProvider: "BingDirect",
    webSearchEnabled: true,
    webSearchConfig: {},
    webSearchProvider: "DeepSeek WebSearch",
    startupSiteEnabled: false,
    startupSiteQueries: [],
    enabledStartupSites: []
  });

  assert.deepEqual(runs[0].channels.filter(Boolean).map((channel) => channel.key), [
    "configured",
    "web-search"
  ]);
  assert.deepEqual(runs[0].channels.filter(Boolean).map((channel) => channel.role), [
    "primary",
    "fallback"
  ]);
});
