"use strict";

const { maskSecret } = require("./secret.js");
const { normalizeChromiumSearchEngineConfig, normalizeChromiumSearchEngines } = require("../chromium-search-engine-config.js");

function getChromiumSearchConfig(env = process.env) {
  const adminToken = String(env.CHROMIUM_SEARCH_ADMIN_TOKEN || "");
  return {
    baseUrl: String(env.CHROMIUM_SEARCH_BASE_URL || ""),
    bingBaseUrl: String(env.CHROMIUM_SEARCH_BING_BASE_URL || ""),
    braveBaseUrl: String(env.CHROMIUM_SEARCH_BRAVE_BASE_URL || ""),
    startpageBaseUrl: String(env.CHROMIUM_SEARCH_STARTPAGE_BASE_URL || ""),
    defaultEngines: String(env.CHROMIUM_SEARCH_DEFAULT_ENGINES || ""),
    engineConfig: String(env.CHROMIUM_SEARCH_ENGINE_CONFIG || ""),
    defaultLanguage: String(env.CHROMIUM_SEARCH_DEFAULT_LANGUAGE || ""),
    defaultCategories: String(env.CHROMIUM_SEARCH_DEFAULT_CATEGORIES || ""),
    timeoutMs: String(env.CHROMIUM_SEARCH_TIMEOUT_MS || ""),
    maxAttempts: String(env.CHROMIUM_SEARCH_MAX_ATTEMPTS || ""),
    maxResults: String(env.CHROMIUM_SEARCH_MAX_RESULTS || ""),
    adminTokenConfigured: Boolean(adminToken),
    adminTokenMask: adminToken ? maskSecret(adminToken) : ""
  };
}

function getEffectiveChromiumSearchConfig(env = process.env) {
  const editable = getChromiumSearchConfig(env);
  return {
    ...editable,
    baseUrl: editable.baseUrl || `http://127.0.0.1:${positiveInt(env.CHROMIUM_SEARCH_PORT, 8090)}`,
    bingBaseUrl: editable.bingBaseUrl || "https://www.bing.com",
    braveBaseUrl: editable.braveBaseUrl || "https://search.brave.com",
    startpageBaseUrl: editable.startpageBaseUrl || "https://www.startpage.com",
    defaultEngines: normalizeChromiumSearchEngines(editable.defaultEngines),
    engineConfig: normalizeChromiumSearchEngineConfig(editable.engineConfig),
    defaultLanguage: editable.defaultLanguage || "zh-CN",
    defaultCategories: normalizeCategories(editable.defaultCategories || "general"),
    timeoutMs: positiveInt(editable.timeoutMs, 15000),
    maxAttempts: positiveInt(editable.maxAttempts, 2),
    maxResults: positiveInt(editable.maxResults, 20),
    adminToken: String(env.CHROMIUM_SEARCH_ADMIN_TOKEN || "")
  };
}

function normalizeCategories(value) {
  const allowed = new Set(["general", "news"]);
  const categories = Array.from(new Set(String(value || "").split(",").map((item) => item.trim().toLowerCase()).filter((item) => allowed.has(item))));
  return categories.length ? categories.join(",") : "general";
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = { getChromiumSearchConfig, getEffectiveChromiumSearchConfig, normalizeCategories };
