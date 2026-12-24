"use strict";

const crypto = require("node:crypto");
const { Cache } = require("../shared/cache.js");
const { canonicalizeSearchResultUrl } = require("../shared/search-result-url.js");

function createWebPageCacheService({
  corpusStore = null,
  ttlMs = 24 * 60 * 60 * 1000,
  memoryMaxEntries = 200,
  now = Date.now
} = {}) {
  const memory = new Cache({
    name: "web-page-content",
    ttlMs,
    maxSize: memoryMaxEntries,
    now
  });
  const inFlight = new Map();

  async function read(url, { refresh = false, includeExpired = false } = {}) {
    const key = canonicalizeSearchResultUrl(url);
    if (!key || refresh) return null;
    const hot = memory.get(key);
    if (hot) return { ...hot, cache: { layer: "memory", hit: true } };
    let stored = null;
    try {
      stored = await corpusStore?.readPageByUrl?.(key, { includeExpired });
    } catch {
      stored = null;
    }
    if (!stored) return null;
    memory.set(key, stored, remainingTtl(stored.expiresAt, ttlMs, now));
    return { ...stored, cache: { layer: "postgres", hit: true } };
  }

  async function write(page = {}) {
    const key = canonicalizeSearchResultUrl(page.canonicalUrl || page.url);
    if (!key || !isReusablePage(page)) return page;
    const reusable = {
      ...page,
      canonicalUrl: key,
      contentHash: page.contentHash || contentHash(page.rawMarkdown || page.text || ""),
      fetchedAt: page.fetchedAt || new Date(now()).toISOString(),
      fullText: true
    };
    memory.set(key, reusable);
    try {
      await corpusStore?.upsertPage?.(reusable, { ttlMs });
    } catch {}
    return reusable;
  }

  async function run(url, loader, options = {}) {
    const key = canonicalizeSearchResultUrl(url);
    if (!key || typeof loader !== "function") return loader();
    const cached = await read(key, options);
    if (cached) return cached;
    if (inFlight.has(key)) return inFlight.get(key);
    const promise = Promise.resolve()
      .then(loader)
      .then(async (page) => {
        if (isReusablePage(page)) return write(page);
        let stale = null;
        if (options.allowStaleOnFailure !== false) {
          try {
            stale = await corpusStore?.readPageByUrl?.(key, { includeExpired: true });
          } catch {}
        }
        return stale
          ? { ...stale, cache: { layer: "postgres-stale", hit: true, stale: true } }
          : page;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  }

  return {
    recordCandidates: (...args) => corpusStore?.upsertFrontierCandidates?.(...args) || Promise.resolve([]),
    read,
    run,
    search: (...args) => corpusStore?.searchPages?.(...args) || Promise.resolve([]),
    stats: () => ({ ...memory.stats(), inFlight: inFlight.size }),
    write
  };
}

function isReusablePage(page = {}) {
  const text = String(page.text || page.rawMarkdown || "").trim();
  return text.length > 0
    && !page.error
    && page.quality?.verdict !== "bad"
    && page.aiAudit?.valid !== false;
}

function contentHash(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function remainingTtl(expiresAt, fallback, now) {
  const expiry = new Date(expiresAt || "").getTime();
  const remaining = Number.isFinite(expiry) ? expiry - Number(now()) : fallback;
  return { ttlMs: Math.max(1, remaining > 0 ? remaining : fallback) };
}

module.exports = {
  contentHash,
  createWebPageCacheService,
  isReusablePage
};
