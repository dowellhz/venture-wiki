"use strict";

const { createAbortError } = require("../shared/retry-core.js");

class SearchRequestBudget {
  constructor({ timeoutMs = 35000, parentSignal = null, schedule = setTimeout, cancel = clearTimeout } = {}) {
    this.controller = new AbortController();
    this.expired = false;
    this.parentSignal = parentSignal;
    this.cancel = cancel;
    this.parentAbort = () => this.controller.abort(parentSignal?.reason || createAbortError());
    if (parentSignal?.aborted) this.parentAbort();
    else parentSignal?.addEventListener?.("abort", this.parentAbort, { once: true });
    this.timer = schedule(() => {
      this.expired = true;
      this.controller.abort(createAbortError());
    }, positiveInt(timeoutMs, 35000));
  }

  get signal() {
    return this.controller.signal;
  }

  dispose() {
    this.cancel(this.timer);
    this.parentSignal?.removeEventListener?.("abort", this.parentAbort);
  }
}

function createSearchRequestBudget(options = {}) {
  return new SearchRequestBudget(options);
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = { SearchRequestBudget, createSearchRequestBudget };
