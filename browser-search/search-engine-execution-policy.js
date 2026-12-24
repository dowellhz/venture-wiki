"use strict";

const { createAbortError } = require("../shared/retry-core.js");
const { createSearchQueueFullError } = require("./search-engine-error.js");

class SearchEngineExecutionPolicy {
  constructor({ engine, maxConcurrency = 1, maxQueuedRequests = 10, minimumIntervalMs = 0, now = () => Date.now(), schedule = setTimeout, cancel = clearTimeout } = {}) {
    if (!engine) throw new TypeError("engine is required");
    this.engine = String(engine);
    this.now = now;
    this.schedule = schedule;
    this.cancel = cancel;
    this.active = 0;
    this.queue = [];
    this.rejected = 0;
    this.nextStartAt = 0;
    this.timer = null;
    this.updateConfig({ maxConcurrency, maxQueuedRequests, minimumIntervalMs });
  }

  async execute(operation, { signal = null } = {}) {
    if (typeof operation !== "function") throw new TypeError("operation is required");
    const release = await this.acquire(signal);
    try {
      return await operation();
    } finally {
      release();
    }
  }

  updateConfig(config = {}) {
    if (config.maxConcurrency !== undefined) this.maxConcurrency = boundedInt(config.maxConcurrency, 1, 1, 20);
    if (config.maxQueuedRequests !== undefined) this.maxQueuedRequests = boundedInt(config.maxQueuedRequests, 10, 0, 100);
    if (config.minimumIntervalMs !== undefined) this.minimumIntervalMs = boundedInt(config.minimumIntervalMs, 0, 0, 60000);
    if (this.timer) {
      this.cancel(this.timer);
      this.timer = null;
    }
    this.drain();
  }

  status() {
    return {
      activeRequests: this.active,
      queuedRequests: this.queue.length,
      rejectedRequests: this.rejected,
      maxConcurrency: this.maxConcurrency,
      maxQueuedRequests: this.maxQueuedRequests,
      minimumIntervalMs: this.minimumIntervalMs,
      nextStartAt: this.nextStartAt
    };
  }

  acquire(signal) {
    if (signal?.aborted) return Promise.reject(createAbortError());
    if (this.canStart()) return Promise.resolve(this.start());
    if (this.queue.length >= this.maxQueuedRequests) {
      this.rejected += 1;
      return Promise.reject(createSearchQueueFullError(this.engine));
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, abort: null };
      waiter.abort = () => {
        this.queue = this.queue.filter((item) => item !== waiter);
        reject(createAbortError());
      };
      signal?.addEventListener?.("abort", waiter.abort, { once: true });
      this.queue.push(waiter);
      this.drain();
    });
  }

  canStart() {
    return this.active < this.maxConcurrency && this.now() >= this.nextStartAt;
  }

  start() {
    this.active += 1;
    this.nextStartAt = this.now() + this.minimumIntervalMs;
    return once(() => {
      this.active = Math.max(0, this.active - 1);
      this.drain();
    });
  }

  drain() {
    if (!this.queue.length || this.active >= this.maxConcurrency) return;
    const delay = Math.max(0, this.nextStartAt - this.now());
    if (delay > 0) {
      if (!this.timer) this.timer = this.schedule(() => { this.timer = null; this.drain(); }, delay);
      return;
    }
    while (this.queue.length && this.canStart()) {
      const waiter = this.queue.shift();
      waiter.signal?.removeEventListener?.("abort", waiter.abort);
      if (waiter.signal?.aborted) continue;
      waiter.resolve(this.start());
    }
  }
}

function boundedInt(value, fallback, min, max) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function once(fn) {
  let called = false;
  return () => { if (!called) { called = true; fn(); } };
}

function createSearchEngineExecutionPolicy(options = {}) {
  return new SearchEngineExecutionPolicy(options);
}

module.exports = { SearchEngineExecutionPolicy, createSearchEngineExecutionPolicy };
