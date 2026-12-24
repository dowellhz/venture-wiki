"use strict";

const { createCache } = require("../../shared/cache-core.js");

function createEntryPresentationPlanCache({
  cache = createCache({ name: "entry-presentation-plan", ttlMs: 24 * 60 * 60 * 1000, maxSize: 80 })
} = {}) {
  const pending = new Map();

  function keyFor(entry = {}, profile = "default") {
    const revision = entry.contentHash || entry.updatedAt || entry.version || entry.ingestedAt || "unversioned";
    return [entry.id || "entry", revision, profile, "v3"].map(String).join(":");
  }

  function get(entry, profile) {
    return cache.get(keyFor(entry, profile));
  }

  function set(entry, profile, value, options = {}) {
    cache.set(keyFor(entry, profile), value, options);
    return value;
  }

  async function getOrCreate(entry, profile, factory, options = {}) {
    const key = keyFor(entry, profile);
    const cached = cache.get(key);
    if (cached) return cached;
    if (pending.has(key)) return pending.get(key);
    const task = Promise.resolve().then(factory).then((value) => {
      if (value) cache.set(key, value, options);
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }

  function invalidate(entryId = "") {
    const prefix = `${String(entryId || "")}:`;
    let removed = 0;
    for (const key of cache.keys()) {
      if (!entryId || String(key).startsWith(prefix)) {
        cache.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  return { get, getOrCreate, invalidate, keyFor, set, stats: () => cache.stats() };
}

module.exports = {
  createEntryPresentationPlanCache
};
