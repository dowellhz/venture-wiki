"use strict";

const { createCache } = require("../shared/cache.js");

const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000;

function createVersionedSimilarityCache({
  namespace = "company-similarity",
  readVersion,
  readCorpus,
  corpusCache = createCache({
    name: `${namespace}-corpus`,
    ttlMs: DEFAULT_CACHE_TTL_MS,
    maxSize: 2
  }),
  resultCache = createCache({
    name: `${namespace}-results`,
    ttlMs: DEFAULT_CACHE_TTL_MS,
    maxSize: 1000
  })
} = {}) {
  async function run(resultKey = "", compute) {
    const context = await loadCorpus();
    if (!context.cacheable) {
      return {
        value: await compute(context.corpus),
        cache: cacheMetadata("bypass", context)
      };
    }
    const key = `${namespace}:${context.version}:${String(resultKey || "")}`;
    const cached = resultCache.get(key);
    if (cached !== undefined) {
      return {
        value: await cached,
        cache: cacheMetadata("hit", context)
      };
    }
    const pending = Promise.resolve().then(() => compute(context.corpus));
    resultCache.set(key, pending);
    try {
      const value = await pending;
      resultCache.set(key, value);
      return {
        value,
        cache: cacheMetadata("miss", context)
      };
    } catch (error) {
      resultCache.delete(key);
      throw error;
    }
  }

  async function loadCorpus() {
    if (typeof readVersion !== "function") {
      return {
        version: "",
        corpus: await readCorpus(),
        corpusStatus: "bypass",
        cacheable: false
      };
    }
    const version = String(await readVersion() || "").trim();
    if (!version) {
      return {
        version: "",
        corpus: await readCorpus(),
        corpusStatus: "bypass",
        cacheable: false
      };
    }
    const key = `${namespace}:${version}`;
    const cached = corpusCache.get(key);
    if (cached !== undefined) {
      return {
        version,
        corpus: await cached,
        corpusStatus: "hit",
        cacheable: true
      };
    }
    const pending = Promise.resolve().then(readCorpus);
    corpusCache.set(key, pending);
    try {
      const corpus = await pending;
      corpusCache.set(key, corpus);
      return { version, corpus, corpusStatus: "miss", cacheable: true };
    } catch (error) {
      corpusCache.delete(key);
      throw error;
    }
  }

  function stats() {
    return {
      corpus: corpusCache.stats(),
      results: resultCache.stats()
    };
  }

  return { run, stats };
}

function cacheMetadata(status, context = {}) {
  return {
    status,
    corpusStatus: context.corpusStatus || "bypass",
    corpusVersion: context.version || ""
  };
}

module.exports = {
  DEFAULT_CACHE_TTL_MS,
  createVersionedSimilarityCache
};
