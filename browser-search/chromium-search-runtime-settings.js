"use strict";

const { normalizeChromiumSearchEngineConfig, normalizeChromiumSearchEngines } = require("../shared/chromium-search-engine-config.js");

class ChromiumSearchRuntimeSettings {
  constructor({ initialSettings = {}, applySettings = () => {} } = {}) {
    this.applySettings = applySettings;
    this.settings = normalizeChromiumSearchSettings(initialSettings);
    this.applySettings(this.settings);
  }

  get() {
    return { ...this.settings };
  }

  update(next = {}) {
    this.settings = normalizeChromiumSearchSettings({ ...this.settings, ...next });
    this.applySettings(this.settings);
    return this.get();
  }
}

function normalizeChromiumSearchSettings(value = {}) {
  return {
    bingBaseUrl: normalizeHttpOrigin(value.bingBaseUrl) || "https://www.bing.com",
    braveBaseUrl: normalizeHttpOrigin(value.braveBaseUrl) || "https://search.brave.com",
    startpageBaseUrl: normalizeHttpOrigin(value.startpageBaseUrl) || "https://www.startpage.com",
    defaultEngines: normalizeChromiumSearchEngines(value.defaultEngines),
    defaultLanguage: normalizeLanguage(value.defaultLanguage),
    defaultCategories: normalizeCategories(value.defaultCategories),
    engineConfig: normalizeChromiumSearchEngineConfig(value.engineConfig),
    rankingMode: String(value.rankingMode || "interleave").toLowerCase() === "rrf" ? "rrf" : "interleave",
    engineWeights: normalizeWeights(value.engineWeights),
    maxResultsPerHost: clampInt(value.maxResultsPerHost, 3, 1, 20),
    requestTimeoutMs: clampInt(value.requestTimeoutMs, 35000, 1000, 120000),
    timeoutMs: clampInt(value.timeoutMs, 15000, 1000, 60000),
    maxAttempts: clampInt(value.maxAttempts, 2, 1, 5),
    maxResults: clampInt(value.maxResults, 20, 1, 50)
  };
}

function normalizeWeights(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([name, weight]) => [name, Number(weight)]).filter(([, weight]) => Number.isFinite(weight) && weight > 0));
}

function normalizeHttpOrigin(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.origin;
  } catch {
    return "";
  }
}

function normalizeLanguage(value) {
  const language = String(value || "zh-CN").trim();
  return /^[a-z]{2}-[A-Z]{2}$/.test(language) ? language : "zh-CN";
}

function normalizeCategories(value) {
  const allowed = new Set(["general", "news"]);
  const categories = Array.from(new Set(String(value || "general").split(",").map((item) => item.trim().toLowerCase()).filter((item) => allowed.has(item))));
  return categories.length ? categories.join(",") : "general";
}

function clampInt(value, fallback, min, max) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function createChromiumSearchRuntimeSettings(options = {}) {
  return new ChromiumSearchRuntimeSettings(options);
}

module.exports = { ChromiumSearchRuntimeSettings, createChromiumSearchRuntimeSettings, normalizeChromiumSearchSettings };
