const { SearchProvider } = require("./search-provider.js");
const { createUsCompanySearchService } = require("../us-search-service.js");

class BingDirectProvider extends SearchProvider {
  constructor({ searchService = null, serviceOptions = {} } = {}) {
    super({ name: "bing-direct", label: "BingDirect" });
    this.searchService = searchService || createUsCompanySearchService(serviceOptions);
  }

  shouldUseConfiguredSearch(config = {}) {
    const service = this.searchService;
    if (typeof service.shouldUseConfiguredSearch === "function") {
      return Boolean(service.shouldUseConfiguredSearch(config));
    }
    return String(config?.scope || "") === "us_company_radar";
  }

  get supportsQueryCheckpoint() {
    return this.searchService.supportsQueryCheckpoint === true;
  }

  async search(query, context = {}) {
    const pages = await this.fetchConfiguredSearchPages(query, [
      { key: "query", query }
    ], context, context.config || {});
    return { urls: pages.map((page) => page.url).filter(Boolean), pages, text: "" };
  }

  async fetchConfiguredSearchPages(subject, queries, context = {}, config = {}) {
    const result = await this.fetchConfiguredSearchResult(subject, queries, context, config);
    return result.pages;
  }

  async fetchConfiguredSearchResult(subject, queries, context = {}, config = {}) {
    const service = this.searchService;
    if (typeof service.fetchConfiguredSearchResult === "function") {
      return service.fetchConfiguredSearchResult(subject, queries, context, config);
    }
    if (typeof service.fetchDirectBingSearchResult === "function") {
      return service.fetchDirectBingSearchResult(subject, queries, context, config);
    }
    if (typeof service.fetchConfiguredSearchPages === "function") {
      return {
        pages: await service.fetchConfiguredSearchPages(subject, queries, context, config),
        failures: []
      };
    }
    if (typeof service.fetchDirectBingSearchPages === "function") {
      return {
        pages: await service.fetchDirectBingSearchPages(subject, queries, context, config),
        failures: []
      };
    }
    return { pages: [], failures: [] };
  }

  isSearchNoise(page = {}) {
    const service = this.searchService;
    return typeof service.isSearchNoise === "function" ? service.isSearchNoise(page) : false;
  }
}

function createBingDirectProvider(options = {}) {
  return new BingDirectProvider(options);
}

module.exports = { BingDirectProvider, createBingDirectProvider };
