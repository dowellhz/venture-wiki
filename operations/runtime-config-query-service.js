"use strict";

function createRuntimeConfigQueryService({
  getModelConfig,
  getEditableRuntimeConfig,
  getRuntimeCrawlerConfig,
  checkRuntimeConfigConsistency = null,
  readCrawlerStatuses = () => ({})
} = {}) {
  async function readModelConfig() {
    assertFunction(getModelConfig, "model config reader");
    assertFunction(getRuntimeCrawlerConfig, "crawler config reader");
    return getModelConfig(getRuntimeCrawlerConfig());
  }

  async function readRuntimeConfig() {
    assertFunction(getEditableRuntimeConfig, "editable config reader");
    assertFunction(getRuntimeCrawlerConfig, "crawler config reader");
    const config = attachCrawlerRuntimeStatus(
      getEditableRuntimeConfig(getRuntimeCrawlerConfig()),
      readCrawlerStatuses()
    );
    if (typeof checkRuntimeConfigConsistency === "function") {
      config.consistency = await checkRuntimeConfigConsistency();
    }
    return config;
  }

  async function readConsistency() {
    if (typeof checkRuntimeConfigConsistency !== "function") {
      throw new Error("Runtime config consistency reader unavailable");
    }
    return checkRuntimeConfigConsistency();
  }

  return Object.freeze({ readModelConfig, readRuntimeConfig, readConsistency });
}

function attachCrawlerRuntimeStatus(config = {}, statuses = {}) {
  const sites = Array.isArray(config.crawler?.startupSites) ? config.crawler.startupSites : [];
  if (!sites.length) return config;
  return {
    ...config,
    crawler: {
      ...(config.crawler || {}),
      startupSites: sites.map((site) => ({
        ...site,
        lastStatus: statuses?.[site.id] || null
      }))
    }
  };
}

function assertFunction(value, label) {
  if (typeof value !== "function") throw new Error(`Runtime config ${label} unavailable`);
}

module.exports = { attachCrawlerRuntimeStatus, createRuntimeConfigQueryService };
