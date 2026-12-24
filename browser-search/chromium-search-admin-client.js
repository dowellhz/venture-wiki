"use strict";

const { Result } = require("../shared/result.js");

function createChromiumSearchAdminClient({ getConfig, fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  if (typeof getConfig !== "function") throw new TypeError("getConfig is required");

  async function getStatus() {
    return request("/health");
  }

  async function getStats() {
    return request("/stats");
  }

  async function probeEngine(engine, query = "OpenAI funding") {
    const config = getConfig();
    return request(`/admin/engines/${encodeURIComponent(engine)}/probe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.adminToken ? { Authorization: `Bearer ${config.adminToken}` } : {})
      },
      body: JSON.stringify({ query })
    });
  }

  async function testSearch(query = "OpenAI funding") {
    const config = getConfig();
    const url = new URL("/search", effectiveBaseUrl(config));
    url.searchParams.set("q", String(query || "OpenAI funding").trim());
    url.searchParams.set("format", "json");
    url.searchParams.set("language", config.defaultLanguage || "zh-CN");
    url.searchParams.set("categories", config.defaultCategories || "general");
    url.searchParams.set("results", String(config.maxResults || 5));
    const startedAt = Date.now();
    const result = await request(url.toString());
    if (!result.ok) return result;
    const results = Array.isArray(result.payload?.results) ? result.payload.results : [];
    return Result.ok({
      latencyMs: Date.now() - startedAt,
      results: results.slice(0, 5),
      resultCount: Number(result.payload?.number_of_results || result.payload?.results?.length || 0),
      engines: Array.from(new Set(results.flatMap((item) => item?.engines || [item?.engine]).filter(Boolean))),
      unresponsiveEngines: result.payload?.unresponsive_engines || [],
      query: result.payload?.query || query
    });
  }

  async function applySettings(settings = {}) {
    const config = getConfig();
    return request("/admin/config", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...(config.adminToken ? { Authorization: `Bearer ${config.adminToken}` } : {})
      },
      body: JSON.stringify(settings)
    });
  }

  async function refreshSettings() {
    const config = getConfig();
    return applySettings({
      bingBaseUrl: config.bingBaseUrl,
      braveBaseUrl: config.braveBaseUrl,
      startpageBaseUrl: config.startpageBaseUrl,
      defaultEngines: config.defaultEngines,
      engineConfig: config.engineConfig,
      defaultLanguage: config.defaultLanguage,
      defaultCategories: config.defaultCategories,
      timeoutMs: config.timeoutMs,
      maxAttempts: config.maxAttempts,
      maxResults: config.maxResults
    });
  }

  async function request(pathname, options = {}) {
    const config = getConfig();
    const url = /^https?:\/\//i.test(pathname) ? pathname : new URL(pathname, effectiveBaseUrl(config)).toString();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { ...options, signal: controller.signal });
      const text = await response.text();
      const payload = text ? JSON.parse(text) : {};
      if (!response.ok) return Result.fail(payload.error || `Chromium Search HTTP ${response.status}`, { status: response.status, payload });
      return Result.ok({ status: response.status, payload });
    } catch (error) {
      return Result.fail(error?.name === "AbortError" ? "Chromium Search 请求超时" : error);
    } finally {
      clearTimeout(timeout);
    }
  }

  return { applySettings, getStats, getStatus, probeEngine, refreshSettings, testSearch };
}

function effectiveBaseUrl(config = {}) {
  return String(config.baseUrl || "http://127.0.0.1:8090").replace(/\/+$/, "") + "/";
}

module.exports = { createChromiumSearchAdminClient, effectiveBaseUrl };
