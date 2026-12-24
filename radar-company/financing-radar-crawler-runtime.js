"use strict";

const path = require("node:path");

const { NO_EVIDENCE_TEXT } = require("../shared/no-evidence-text.js");
const { readPositiveInt } = require("./worker-runtime.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const { COMPANY_SEARCH_INTENTS } = require("../shared/shared-config.js");
const { createStructuredJsonModelService } = require("../ai/public.js");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { createCrawlerPageRuntime } = require("../crawler/crawler-page-runtime.js");
const { publicConfig, buildSearchUnitRevisions } = require("./financing-search-checkpoint-revisions.js");

function createFinancingRadarCrawlerRuntime(deps = {}) {
  const rootDir = deps.rootDir;
  const stateStore = deps.stateStore;
  const getRuntimeEnvValue = deps.getRuntimeEnvValue || (() => "");
  const minParsedTextLength = Math.max(1, Number(deps.minParsedTextLength || 20));
  const defaults = {
    maxSearchQueries: 4,
    maxCandidatePages: 12,
    maxHydratedPages: 6,
    ...(deps.defaults || {})
  };
  let cached = null;
  return function getCrawlerRuntime() {
    const crawler = deps.getCrawlerConfig();
    const webSearch = deps.getWebSearchConfig();
    const model = deps.getModelConfig();
    const crawlerRuntime = deps.getCrawlerRuntimeConfig();
    const snapshot = structuredClone({
      crawler, webSearch: { ...webSearch, apiKey: webSearch.apiKey },
      model: { ...model, apiKey: model.apiKey, requiresApiKey: model.requiresApiKey }, crawlerRuntime,
      limits: {
        maxSearchQueries: readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_MAX_SEARCH_QUERIES") || getRuntimeEnvValue("CRAWLER_MAX_SEARCH_QUERIES"), defaults.maxSearchQueries),
        maxCandidatePages: readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_MAX_CANDIDATE_PAGES") || getRuntimeEnvValue("CRAWLER_MAX_CANDIDATE_PAGES"), defaults.maxCandidatePages),
        maxHydratedPages: readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_MAX_HYDRATED_PAGES") || getRuntimeEnvValue("CRAWLER_MAX_HYDRATED_PAGES"), defaults.maxHydratedPages),
        targetUsablePages: readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_TARGET_USABLE_PAGES") || getRuntimeEnvValue("CRAWLER_TARGET_USABLE_PAGES"), defaults.maxHydratedPages),
        pageFetchTimeoutMs: readPositiveInt(getRuntimeEnvValue("CRAWLER_PAGE_FETCH_TIMEOUT_MS"), 12000),
        searchResultLimit: readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_CHROMIUM_SEARCH_MAX_RESULTS") || getRuntimeEnvValue("CHROMIUM_SEARCH_MAX_RESULTS"), 8),
        startupSiteSearchQueryLimit: readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_STARTUP_SITE_SEARCH_QUERY_LIMIT") || getRuntimeEnvValue("STARTUP_SITE_SEARCH_QUERY_LIMIT"), 5)
      },
      page: { rootDir, minParsedTextLength,
        crawl4aiPythonPath: getRuntimeEnvValue("CRAWL4AI_PYTHON") || path.join(rootDir, ".venv-crawl4ai/bin/python"),
        cacheTtlMs: readPositiveInt(getRuntimeEnvValue("WEB_PAGE_CACHE_TTL_MS"), 24 * 60 * 60 * 1000),
        cacheMaxEntries: readPositiveInt(getRuntimeEnvValue("WEB_PAGE_CACHE_MAX_ENTRIES"), 200) },
      searchTimeoutMs: readPositiveInt(getRuntimeEnvValue("CHROMIUM_SEARCH_TIMEOUT_MS"), 12000)
    });
    const runtimeRevision = buildPipelineInputRevision(snapshot);
    if (cached?.revision === runtimeRevision) return cached.promise;
    const promise = Promise.resolve().then(() => {
      const structuredJsonModelService = deps.structuredJsonModelService || (deps.createStructuredJsonModelService || createStructuredJsonModelService)({
        getModelConfig: () => structuredClone(snapshot.model),
        appendAuditEvent: stateStore.appendAuditEvent,
        signalWithTimeout
      });
      const pageRuntime = (deps.createCrawlerPageRuntime || createCrawlerPageRuntime)({
        ...snapshot.page, pythonPath: path.join(rootDir, ".venv/bin/python"),
        cleanPublicPageText, webPageCorpusStore: deps.webPageCorpusStore,
        structuredJsonModelService, appendAuditEvent: stateStore.appendAuditEvent
      });
      const crawlerService = (deps.createCrawlerService || createCrawlerService)({
        companySearchIntents: COMPANY_SEARCH_INTENTS, minParsedTextLength,
        defaultSearchTimeoutMs: snapshot.searchTimeoutMs, noEvidenceText: NO_EVIDENCE_TEXT,
        cleanPublicPageText, webContentExtractor: pageRuntime.webContentExtractor,
        webPageCacheService: pageRuntime.webPageCacheService,
        pageContentQualityService: pageRuntime.pageContentQualityService,
        pageContentAiAuditService: pageRuntime.pageContentAiAuditService,
        searchLimits: structuredClone(snapshot.limits), appendAuditEvent: stateStore.appendAuditEvent,
        getCrawlerConfig: () => structuredClone(snapshot.crawler), getWebSearchConfig: () => structuredClone(snapshot.webSearch),
        crawlerRuntimeConfig: () => structuredClone(snapshot.crawlerRuntime),
        throwIfAborted, isAbortError, signalWithTimeout
      });
      return { crawlerService, checkpointRevision: buildSearchCheckpointRevision(snapshot),
        searchUnitRevisions: buildSearchUnitRevisions(snapshot) };
    });
    cached = { revision: runtimeRevision, promise };
    promise.catch(() => { if (cached?.promise === promise) cached = null; });
    return promise;
  };
}

function buildSearchCheckpointRevision(snapshot) {
  return buildPipelineInputRevision({
    designVersion: "radar-search-runtime-v1", crawler: snapshot.crawler,
    webSearch: publicConfig(snapshot.webSearch), model: publicConfig(snapshot.model),
    crawlerRuntime: publicConfig(snapshot.crawlerRuntime), limits: snapshot.limits,
    page: snapshot.page, searchTimeoutMs: snapshot.searchTimeoutMs
  });
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException("任务已终止", "AbortError");
}

function isAbortError(error) {
  return error?.name === "AbortError" || /abort|aborted|终止/i.test(String(error?.message || error || ""));
}

function signalWithTimeout(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  parentSignal?.addEventListener?.("abort", abort, { once: true });
  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timer);
      parentSignal?.removeEventListener?.("abort", abort);
    }
  };
}

module.exports = {
  createFinancingRadarCrawlerRuntime,
  isAbortError,
  signalWithTimeout,
  throwIfAborted
};
