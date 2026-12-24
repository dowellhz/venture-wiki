"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const { Result } = require("../shared/result.js");

const RESEARCH_MODULE_CAPABILITIES = Object.freeze({
  CN_SEARCH: "research.search.cn-provider",
  DOCUMENT_EXTRACTOR: "research.document-extractor",
  OVERSEAS_SEARCH: "research.search.overseas-provider",
  PAGE_FETCHER: "research.page-fetcher",
  SERVICE: "research.service"
});

function createResearchModule() {
  const capability = RESEARCH_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "research",
    version: "1",
    requires: [capability.CN_SEARCH, capability.OVERSEAS_SEARCH],
    optional: [capability.PAGE_FETCHER, capability.DOCUMENT_EXTRACTOR],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "query", name: "research.search.cn", version: 1, role: "handles" },
      { kind: "query", name: "research.search.overseas", version: 1, role: "handles" },
      { kind: "query", name: "research.page.fetch", version: 1, role: "handles" },
      { kind: "command", name: "research.document.extract", version: 1, role: "handles" }
    ],
    create: (context) => {
      const cnSearch = assertSearchProvider(context[capability.CN_SEARCH], "CN Chromium");
      const overseasSearch = assertSearchProvider(context[capability.OVERSEAS_SEARCH], "overseas Bing");
      const pageFetcher = context[capability.PAGE_FETCHER] || null;
      const documentExtractor = context[capability.DOCUMENT_EXTRACTOR] || null;
      if (cnSearch === overseasSearch) {
        throw new Error("Research CN and overseas search providers must remain independent");
      }
      const service = Object.freeze({
        searchCn: (message) => executeSearch(cnSearch, message),
        searchOverseas: (message) => executeSearch(overseasSearch, message),
        fetchPage: (message = {}) => typeof pageFetcher?.fetchPublicPage === "function"
          ? pageFetcher.fetchPublicPage(message.url, message.options)
          : Result.fail("公开页面抓取能力未启用", { unavailable: true }),
        extractDocument: (message = {}, executionContext) => (
          typeof documentExtractor?.extractFile === "function"
            ? documentExtractor.extractFile({
                ...(message.input || {}),
                ...(executionContext?.signal ? { signal: executionContext.signal } : {}),
                ...(executionContext?.onProgress ? { onProgress: executionContext.onProgress } : {})
              })
            : Result.fail("文档抽取能力未启用", { unavailable: true })
        )
      });
      return {
        capabilities: { [capability.SERVICE]: service },
        contractHandlers: [
          { kind: "query", name: "research.search.cn", version: 1, handler: service.searchCn },
          { kind: "query", name: "research.search.overseas", version: 1, handler: service.searchOverseas },
          { kind: "query", name: "research.page.fetch", version: 1, handler: service.fetchPage },
          { kind: "command", name: "research.document.extract", version: 1, handler: service.extractDocument }
        ]
      };
    }
  });
}

function assertSearchProvider(provider, label) {
  if (typeof provider?.fetchConfiguredSearchInfo !== "function") {
    throw new Error(`${label} research search provider unavailable`);
  }
  return provider;
}

function executeSearch(provider, message = {}) {
  const search = message.mode === "company"
    && typeof provider.fetchCompanyInfoByQueries === "function"
    ? provider.fetchCompanyInfoByQueries.bind(provider)
    : provider.fetchConfiguredSearchInfo.bind(provider);
  return search(
    String(message.subject || "").trim(),
    Array.isArray(message.queries) ? message.queries : [],
    message.context && typeof message.context === "object" ? message.context : {}
  );
}

module.exports = { RESEARCH_MODULE_CAPABILITIES, createResearchModule };
