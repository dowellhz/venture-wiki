"use strict";

const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const { crawlerSearchBaseUrl } = require("../crawler/providers/search-provider-registry.js");

function publicConfig(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([key]) =>
    !["apiKey", "apiKeyMask", "profiles", "tokenStorage", "webSearchApiKey", "deepseekApiKey"].includes(key)));
}

function buildSearchUnitRevisions(snapshot) {
  const { crawler, limits, page } = snapshot;
  const revision = (kind, config) => buildPipelineInputRevision({ designVersion: "radar-search-unit-config-v1", kind, config });
  return {
    "Chromium Search": revision("chromium", {
      baseUrl: crawlerSearchBaseUrl(crawler), language: crawler.searchLanguage || crawler.language || "zh-CN",
      categories: crawler.searchCategories || "general", resultLimit: limits.searchResultLimit
    }),
    "DeepSeek WebSearch": revision("deepseek", publicConfig(snapshot.webSearch)),
    Bocha: revision("bocha", { baseUrl: snapshot.webSearch.baseUrl, resultLimit: limits.searchResultLimit }),
    StartupSites: revision("startup-sites", { resultLimit: limits.searchResultLimit }),
    BingDirect: revision("bing-direct", {}),
    acquisition: revision("page-acquisition", {
      crawlerRuntime: publicConfig(snapshot.crawlerRuntime), page, pageFetchTimeoutMs: limits.pageFetchTimeoutMs
    }),
    hydration: revision("hydration", {
      model: publicConfig(snapshot.model), crawlerRuntime: publicConfig(snapshot.crawlerRuntime),
      page, pageFetchTimeoutMs: limits.pageFetchTimeoutMs
    })
  };
}

function searchUnitRuntimeRevision(runtime, input) {
  const key = input.operation === "public-page-acquisition-v1" ? "acquisition"
    : ["hydrate-public-page-v1", "public-page-review-v1"].includes(input.operation) ? "hydration" : input.provider;
  return runtime.searchUnitRevisions?.[key] || runtime.checkpointRevision;
}

module.exports = { publicConfig, buildSearchUnitRevisions, searchUnitRuntimeRevision };
