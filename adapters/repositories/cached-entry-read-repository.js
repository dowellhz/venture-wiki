"use strict";

const { createCache } = require("../../shared/cache.js");
const { EntryReadRepositoryPort } = require("../../core/ports/entry-read-repository-port.js");

class CachedEntryReadRepository extends EntryReadRepositoryPort {
  constructor({ entryReadRepository, cache = null, ttlMs = 60000, maxSize = 500 } = {}) {
    super();
    if (!entryReadRepository?.findById) throw new Error("entryReadRepository port is required");
    this.entryReadRepository = entryReadRepository;
    this.cache = cache || createCache({ name: "entry-read-repository", ttlMs, maxSize });
  }

  async findById(id) {
    const entryId = String(id || "").trim();
    if (!entryId) return null;
    return this.cache.getOrSet(`entry:${entryId}`, async () => this.entryReadRepository.findById(entryId));
  }

  async findSummaries(filter = {}) {
    const key = `summaries:${String(filter.type || "").trim()}`;
    return this.cache.getOrSet(key, async () => this.entryReadRepository.findSummaries(filter));
  }

  invalidateEntry(id) {
    return this.cache.invalidate(`entry:${String(id || "").trim()}`);
  }

  invalidateAll() {
    return this.cache.invalidate();
  }
}

module.exports = { CachedEntryReadRepository };
