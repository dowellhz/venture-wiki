"use strict";

const {
  ENGLISH_COMPANY_SEARCH_INTENTS,
  INTAKE_RULES
} = require("../shared/shared-config.js");
const { getCrawlerRuntimeConfig } = require("../shared/runtime-config.js");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { createUsCompanySearchService } = require("../crawler/us-search-service.js");
const { readPositiveIntEnv } = require("./server-utils.js");

function registerDirectBingCrawlerServices(container, {
  env,
  runtimeConfig,
  textRuntime,
  appendAuditEvent,
  lifecycle
} = {}) {
  container
    .register("usCompanySearchProvider", () => createUsCompanySearchService({
      appendAuditEvent,
      throwIfAborted: lifecycle.throwIfAborted,
      isAbortError: lifecycle.isAbortError,
      maxSearchQueries: readPositiveIntEnv("US_COMPANY_RADAR_MAX_SEARCH_QUERIES", runtimeConfig.crawlerSearchLimits.maxSearchQueries, env),
      maxCandidatePages: readPositiveIntEnv("US_COMPANY_RADAR_MAX_CANDIDATE_PAGES", runtimeConfig.crawlerSearchLimits.maxCandidatePages, env),
      resultLimit: readPositiveIntEnv("US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT", runtimeConfig.crawlerSearchLimits.directBingResultLimit, env)
    }))
    .register("englishCompanySearchProvider", () => createUsCompanySearchService({
      appendAuditEvent,
      throwIfAborted: lifecycle.throwIfAborted,
      isAbortError: lifecycle.isAbortError,
      maxSearchQueries: readPositiveIntEnv("COMPANY_ENGLISH_MAX_SEARCH_QUERIES", runtimeConfig.crawlerSearchLimits.maxSearchQueries, env),
      maxCandidatePages: readPositiveIntEnv("COMPANY_ENGLISH_MAX_CANDIDATE_PAGES", runtimeConfig.crawlerSearchLimits.maxCandidatePages, env),
      resultLimit: readPositiveIntEnv("COMPANY_ENGLISH_DIRECT_BING_RESULT_LIMIT", runtimeConfig.crawlerSearchLimits.directBingResultLimit, env),
      configuredScopes: ["company_ingest_english"]
    }))
    .register("englishCompanyCrawlerService", ({
      webContentExtractor,
      englishCompanySearchProvider,
      webPageCacheService,
      pageContentQualityService,
      pageContentAiAuditService,
      rerankerService
    }) => createCrawlerService({
      crawlerRuntimeConfig: getCrawlerRuntimeConfig,
      companySearchIntents: ENGLISH_COMPANY_SEARCH_INTENTS,
      minParsedTextLength: textRuntime.minParsedTextLength,
      defaultSearchTimeoutMs: readPositiveIntEnv("COMPANY_ENGLISH_SEARCH_TIMEOUT_MS", runtimeConfig.defaultSearchTimeoutMs, env),
      noEvidenceText: INTAKE_RULES.noEvidenceText,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      webContentExtractor,
      webPageCacheService,
      pageContentQualityService,
      pageContentAiAuditService,
      rerankerService,
      searchLimits: buildEnglishCompanySearchLimits(runtimeConfig.crawlerSearchLimits, env),
      appendAuditEvent,
      getCrawlerConfig: runtimeConfig.getRuntimeEnglishCompanyCrawlerConfig,
      configuredSearchProvider: englishCompanySearchProvider,
      throwIfAborted: lifecycle.throwIfAborted,
      isAbortError: lifecycle.isAbortError,
      signalWithTimeout: lifecycle.signalWithTimeout
    }), [
      "webContentExtractor",
      "englishCompanySearchProvider",
      "webPageCacheService",
      "pageContentQualityService",
      "pageContentAiAuditService",
      "rerankerService"
    ])
    .register("usCompanyRadarCrawlerService", ({
      webContentExtractor,
      usCompanySearchProvider,
      webPageCacheService,
      pageContentQualityService,
      pageContentAiAuditService,
      rerankerService
    }) => createCrawlerService({
      crawlerRuntimeConfig: getCrawlerRuntimeConfig,
      companySearchIntents: runtimeConfig.usCompanySearchIntents,
      minParsedTextLength: textRuntime.minParsedTextLength,
      defaultSearchTimeoutMs: runtimeConfig.defaultUsCompanyRadarSearchTimeoutMs,
      noEvidenceText: INTAKE_RULES.noEvidenceText,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      webContentExtractor,
      webPageCacheService,
      pageContentQualityService,
      pageContentAiAuditService,
      rerankerService,
      searchLimits: buildUsRadarSearchLimits(runtimeConfig.crawlerSearchLimits, env),
      appendAuditEvent,
      getCrawlerConfig: runtimeConfig.getRuntimeUsCompanyRadarCrawlerConfig,
      configuredSearchProvider: usCompanySearchProvider,
      throwIfAborted: lifecycle.throwIfAborted,
      isAbortError: lifecycle.isAbortError,
      signalWithTimeout: lifecycle.signalWithTimeout
    }), [
      "webContentExtractor",
      "usCompanySearchProvider",
      "webPageCacheService",
      "pageContentQualityService",
      "pageContentAiAuditService",
      "rerankerService"
    ]);
}

function buildUsRadarSearchLimits(base, env) {
  return {
    ...base,
    maxSearchQueries: readPositiveIntEnv("US_COMPANY_RADAR_MAX_SEARCH_QUERIES", base.maxSearchQueries, env),
    maxCandidatePages: readPositiveIntEnv("US_COMPANY_RADAR_MAX_CANDIDATE_PAGES", base.maxCandidatePages, env),
    maxHydratedPages: readPositiveIntEnv("US_COMPANY_RADAR_MAX_HYDRATED_PAGES", base.maxHydratedPages, env),
    targetUsablePages: readPositiveIntEnv("US_COMPANY_RADAR_TARGET_USABLE_PAGES", base.targetUsablePages, env),
    directBingResultLimit: readPositiveIntEnv("US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT", base.directBingResultLimit, env)
  };
}

function buildEnglishCompanySearchLimits(base, env) {
  return {
    ...base,
    maxSearchQueries: readPositiveIntEnv("COMPANY_ENGLISH_MAX_SEARCH_QUERIES", base.maxSearchQueries, env),
    maxCandidatePages: readPositiveIntEnv("COMPANY_ENGLISH_MAX_CANDIDATE_PAGES", base.maxCandidatePages, env),
    maxHydratedPages: readPositiveIntEnv("COMPANY_ENGLISH_MAX_HYDRATED_PAGES", base.maxHydratedPages, env),
    targetUsablePages: readPositiveIntEnv("COMPANY_ENGLISH_TARGET_USABLE_PAGES", base.targetUsablePages, env),
    directBingResultLimit: readPositiveIntEnv("COMPANY_ENGLISH_DIRECT_BING_RESULT_LIMIT", base.directBingResultLimit, env)
  };
}

module.exports = { registerDirectBingCrawlerServices };
