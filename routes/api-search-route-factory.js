"use strict";

const { createInternalResearchSearchRoutes } = require("./internal-research-search-routes.js");
const { createOdrSearchRoutes } = require("./odr-search-routes.js");
const { createOdrSearchService } = require("../ai/odr-search-service.js");

function createApiSearchRoutes({
  json,
  logApi,
  readBodyJson,
  crawlerService,
  usCrawlerService,
  searchCnResearch = null,
  wikiSearchService,
  internalApiToken,
  internalResearchSearchProxyUrl
} = {}) {
  return {
    internalResearchSearchRoutes: createInternalResearchSearchRoutes({
      json,
      logApi,
      readBodyJson,
      crawlerService,
      searchResearch: searchCnResearch,
      internalApiToken,
      internalResearchSearchProxyUrl
    }),
    odrSearchRoutes: createOdrSearchRoutes({
      json,
      logApi,
      readBodyJson,
      odrSearchService: createOdrSearchService({
        crawlerService,
        usCrawlerService: usCrawlerService || crawlerService,
        wikiSearchService
      }),
      internalApiToken
    })
  };
}

module.exports = { createApiSearchRoutes };
