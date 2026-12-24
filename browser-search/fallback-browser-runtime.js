"use strict";

const { SEARCH_ENGINE_ERROR_CODES } = require("./search-engine-error.js");

const NO_FALLBACK_CODES = new Set([
  SEARCH_ENGINE_ERROR_CODES.CAPTCHA,
  SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED,
  SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED,
  SEARCH_ENGINE_ERROR_CODES.SUSPENDED,
  SEARCH_ENGINE_ERROR_CODES.QUEUE_FULL
]);

class FallbackBrowserRuntime {
  constructor({ primary, fallback, shouldFallback = defaultShouldFallback, logger = null } = {}) {
    if (!primary?.withPage) throw new TypeError("primary.withPage is required");
    if (!fallback?.withPage) throw new TypeError("fallback.withPage is required");
    this.primary = primary;
    this.fallback = fallback;
    this.shouldFallback = shouldFallback;
    this.logger = logger;
    this.fallbackCount = 0;
    this.lastFallbackAt = "";
    this.lastFallbackReason = "";
  }

  async withPage(run, options = {}) {
    try {
      return await this.primary.withPage(run, options);
    } catch (error) {
      if (!this.shouldFallback(error)) throw error;
      this.fallbackCount += 1;
      this.lastFallbackAt = new Date().toISOString();
      this.lastFallbackReason = String(error?.code || error?.message || error || "primary browser failed").slice(0, 500);
      this.logger?.warn?.("Primary browser failed; retrying with fallback browser", {
        engine: String(options.engine || ""),
        code: String(error?.code || ""),
        error: String(error?.message || error || "")
      });
      return this.fallback.withPage(run, options);
    }
  }

  status() {
    const primary = this.primary.status?.() || null;
    const fallback = this.fallback.status?.() || null;
    return {
      provider: "primary-with-fallback",
      browserConnected: Boolean(primary?.browserConnected || fallback?.browserConnected),
      activeContexts: Number(primary?.activeContexts || 0) + Number(fallback?.activeContexts || 0),
      queuedRequests: Number(primary?.queuedRequests || 0) + Number(fallback?.queuedRequests || 0),
      fallbackCount: this.fallbackCount,
      lastFallbackAt: this.lastFallbackAt,
      lastFallbackReason: this.lastFallbackReason,
      primary,
      fallback
    };
  }

  async close() {
    const results = await Promise.allSettled([
      this.primary.close?.(),
      this.fallback.close?.()
    ]);
    const rejected = results.find((result) => result.status === "rejected");
    if (rejected) throw rejected.reason;
  }
}

function defaultShouldFallback(error) {
  if (error?.name === "AbortError") return false;
  return !NO_FALLBACK_CODES.has(String(error?.code || ""));
}

function createFallbackBrowserRuntime(options = {}) {
  return new FallbackBrowserRuntime(options);
}

module.exports = {
  FallbackBrowserRuntime,
  createFallbackBrowserRuntime,
  defaultShouldFallback
};
