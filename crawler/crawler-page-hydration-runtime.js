"use strict";

const { createCrawlerPageHydrationService } = require("./crawler-page-hydration-service.js");
const {
  createWebCorpusFrontierCandidateService
} = require("./web-corpus-frontier-candidate-service.js");

function createCrawlerPageHydrationRuntime({
  safePublicHttpClient,
  webPageCacheService,
  appendAuditEvent,
  ...hydrationDeps
} = {}) {
  return createCrawlerPageHydrationService({
    ...hydrationDeps,
    frontierCandidateService: createWebCorpusFrontierCandidateService({
      validatePublicUrl: safePublicHttpClient?.validateUrl,
      persistCandidates: webPageCacheService?.recordCandidates,
      appendAuditEvent
    })
  });
}

module.exports = {
  createCrawlerPageHydrationRuntime
};
