"use strict";

const crypto = require("node:crypto");
const { createCache } = require("../shared/cache.js");

class SearchResultCache {
  constructor({ maxEntries = 200, ttlMs = 180000, emptyTtlMs = 30000, now = () => Date.now() } = {}) {
    this.maxEntries = positiveInt(maxEntries, 200);
    this.ttlMs = positiveInt(ttlMs, 180000);
    this.emptyTtlMs = positiveInt(emptyTtlMs, 30000);
    this.now = now;
    this.entries = createCache({ name: "browser-search-results", maxSize: this.maxEntries, ttlMs: this.ttlMs, now });
  }

  get(key) {
    return this.entries.get(key) ?? null;
  }

  set(key, value, { empty = false } = {}) {
    if (!key) return;
    this.entries.set(key, value, { ttlMs: empty ? this.emptyTtlMs : this.ttlMs });
  }

  clear() {
    this.entries.clear();
  }

  status() {
    const stats = this.entries.stats();
    return { size: stats.size, maxEntries: this.maxEntries, ttlMs: this.ttlMs, emptyTtlMs: this.emptyTtlMs,
      hits: stats.hits, misses: stats.misses, evictions: stats.evictions };
  }
}

function buildSearchCacheKey(input = {}, version = 0) {
  const normalized = {
    query: String(input.query || "").trim().toLowerCase(),
    language: String(input.language || ""),
    categories: String(input.categories || ""),
    engines: String(input.engines || ""),
    pageNo: String(input.pageNo || "1"),
    timeRange: String(input.timeRange || ""),
    safeSearch: String(input.safeSearch ?? ""),
    limit: String(input.limit || "10"),
    version: Number(version) || 0
  };
  return crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createSearchResultCache(options = {}) {
  return new SearchResultCache(options);
}

module.exports = { SearchResultCache, buildSearchCacheKey, createSearchResultCache };
