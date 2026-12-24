(function initCacheCore(global) {
class Cache {
  constructor({ ttlMs = 0, maxSize = 0, maxEntries = 0, name = "cache", now = Date.now } = {}) {
    this._store = new Map();
    this._ttlMs = normalizeNonNegativeNumber(ttlMs);
    this._maxSize = normalizeNonNegativeInteger(maxSize || maxEntries);
    this._name = String(name || "cache");
    this._now = typeof now === "function" ? now : Date.now;
    this._hits = 0;
    this._misses = 0;
    this._evictions = 0;
  }

  get name() {
    return this._name;
  }

  get size() {
    this.pruneExpired();
    return this._store.size;
  }

  get(key) {
    const entry = this._store.get(key);
    if (!entry || this._isExpired(entry)) {
      if (entry) this._deleteExpired(key);
      this._misses += 1;
      return undefined;
    }
    this._hits += 1;
    this._touch(key, entry);
    return entry.value;
  }

  has(key) {
    const entry = this._store.get(key);
    if (!entry || this._isExpired(entry)) {
      if (entry) this._deleteExpired(key);
      return false;
    }
    this._touch(key, entry);
    return true;
  }

  set(key, value, options = {}) {
    const now = this._currentTime();
    const ttlMs = options.ttlMs === undefined ? this._ttlMs : normalizeNonNegativeNumber(options.ttlMs);
    if (this._store.has(key)) this._store.delete(key);
    this._store.set(key, {
      value,
      createdAt: now,
      updatedAt: now,
      expiresAt: ttlMs > 0 ? now + ttlMs : 0
    });
    this._evictToMaxSize();
    return this;
  }

  delete(key) {
    return this._store.delete(key);
  }

  clear() {
    this._store.clear();
  }

  invalidate(key) {
    if (arguments.length === 0) {
      this.clear();
      return true;
    }
    return this.delete(key);
  }

  async getOrSet(key, factory, options = {}) {
    if (this.has(key)) return this.get(key);
    const value = await factory();
    this.set(key, value, options);
    return value;
  }

  pruneExpired() {
    for (const [key, entry] of this._store.entries()) {
      if (this._isExpired(entry)) this._deleteExpired(key);
    }
  }

  entries() {
    this.pruneExpired();
    return Array.from(this._store.entries(), ([key, entry]) => [key, entry.value])[Symbol.iterator]();
  }

  keys() {
    this.pruneExpired();
    return this._store.keys();
  }

  values() {
    this.pruneExpired();
    return Array.from(this._store.values(), (entry) => entry.value)[Symbol.iterator]();
  }

  forEach(callback, thisArg = undefined) {
    this.pruneExpired();
    this._store.forEach((entry, key) => {
      callback.call(thisArg, entry.value, key, this);
    });
  }

  stats() {
    this.pruneExpired();
    return {
      name: this._name,
      size: this._store.size,
      ttlMs: this._ttlMs,
      maxSize: this._maxSize,
      hits: this._hits,
      misses: this._misses,
      evictions: this._evictions
    };
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  _currentTime() {
    const value = Number(this._now());
    return Number.isFinite(value) ? value : Date.now();
  }

  _isExpired(entry) {
    return Number(entry?.expiresAt || 0) > 0 && entry.expiresAt <= this._currentTime();
  }

  _deleteExpired(key) {
    if (this._store.delete(key)) this._evictions += 1;
  }

  _touch(key, entry) {
    if (!this._store.has(key)) return;
    this._store.delete(key);
    this._store.set(key, { ...entry, lastAccessedAt: this._currentTime() });
  }

  _evictToMaxSize() {
    if (!this._maxSize) return;
    while (this._store.size > this._maxSize) {
      const oldestKey = this._store.keys().next().value;
      this._store.delete(oldestKey);
      this._evictions += 1;
    }
  }
}

function createCache(options = {}) {
  return new Cache(options);
}

function normalizeNonNegativeNumber(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function normalizeNonNegativeInteger(value) {
  return Math.floor(normalizeNonNegativeNumber(value));
}

const api = {
  Cache,
  createCache
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
if (global) global.WikiCacheCore = api;
})(typeof window !== "undefined" ? window : globalThis);
