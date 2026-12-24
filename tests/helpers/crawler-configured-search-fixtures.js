"use strict";

const { createCrawlerService } = require("../../crawler/crawler-service.js");
const { createUsCompanySearchService } = require("../../crawler/us-search-service.js");
const { createBingDirectProvider } = require("../../crawler/providers/bing-direct-provider.js");

function createConfiguredCrawlerService(overrides = {}) {
  return createCrawlerService({
    companySearchIntents: overrides.companySearchIntents || [],
    minParsedTextLength: 20,
    defaultSearchTimeoutMs: 1000,
    noEvidenceText: "无证据",
    cleanPublicPageText: (text) => String(text || "").replace(/\s+/g, " ").trim(),
    searchLimits: overrides.searchLimits,
    webContentExtractor: overrides.webContentExtractor,
    appendAuditEvent: overrides.appendAuditEvent || (async () => {}),
    getCrawlerConfig: overrides.getCrawlerConfig || (() => ({ provider: "chromium", chromiumSearchBaseUrl: "http://127.0.0.1:8090" })),
    getWebSearchConfig: overrides.getWebSearchConfig,
    crawlerRuntimeConfig: overrides.crawlerRuntimeConfig,
    configuredSearchProvider: overrides.configuredSearchProvider,
    externalSearchBudgetFactory: overrides.externalSearchBudgetFactory,
    resolvePublicHostname: overrides.resolvePublicHostname || (async () => ["8.8.8.8"]),
    throwIfAborted: () => {},
    isAbortError: () => false,
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
  });
}

function createUsConfiguredSearchProvider(overrides = {}) {
  const searchService = createUsCompanySearchService({
    appendAuditEvent: overrides.appendAuditEvent || (async () => {}),
    maxSearchQueries: 3,
    maxCandidatePages: 6,
    resultLimit: 4,
    configuredScopes: overrides.configuredScopes
  });
  return createBingDirectProvider({ searchService });
}

async function withMockedFetch(fetchImpl, run) {
  const originalFetch = global.fetch;
  global.fetch = fetchImpl;
  try {
    return await run();
  } finally {
    global.fetch = originalFetch;
  }
}

function readabilityExtractor(text, title = "") {
  return {
    extract: async ({ url } = {}) => ({
      ok: true,
      engine: "readability",
      title: title || url || "",
      text,
      markdown: text
    })
  };
}

module.exports = {
  createConfiguredCrawlerService,
  createUsConfiguredSearchProvider,
  readabilityExtractor,
  withMockedFetch
};
