"use strict";

const { createAbortError } = require("../shared/retry-core.js");

class InflightSearchRegistry {
  constructor({ maxEntries = 100 } = {}) {
    this.maxEntries = positiveInt(maxEntries, 100);
    this.entries = new Map();
    this.coalescedRequests = 0;
    this.bypassedRequests = 0;
  }

  run(key, operation, { signal = null } = {}) {
    let entry = this.entries.get(key);
    if (!entry) {
      if (this.entries.size >= this.maxEntries) {
        this.bypassedRequests += 1;
        return operation(signal);
      }
      entry = this.createEntry(key, operation);
    } else {
      this.coalescedRequests += 1;
    }
    entry.subscribers += 1;
    return subscribe(entry, signal).finally(() => {
      entry.subscribers = Math.max(0, entry.subscribers - 1);
      if (!entry.settled && entry.subscribers === 0) entry.controller.abort();
    });
  }

  createEntry(key, operation) {
    const controller = new AbortController();
    const entry = { controller, promise: null, settled: false, subscribers: 0 };
    entry.promise = Promise.resolve().then(() => operation(controller.signal)).finally(() => {
      entry.settled = true;
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    this.entries.set(key, entry);
    return entry;
  }

  status() {
    return { activeEntries: this.entries.size, maxEntries: this.maxEntries, coalescedRequests: this.coalescedRequests, bypassedRequests: this.bypassedRequests };
  }
}

function subscribe(entry, signal) {
  if (!signal) return entry.promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const abort = () => reject(createAbortError());
    signal.addEventListener("abort", abort, { once: true });
    entry.promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createInflightSearchRegistry(options = {}) {
  return new InflightSearchRegistry(options);
}

module.exports = { InflightSearchRegistry, createInflightSearchRegistry };
