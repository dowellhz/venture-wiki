"use strict";

const DEFAULT_LIMITS = Object.freeze({
  queries: 8,
  providerCalls: 24,
  searchPages: 24,
  candidateUrls: 12,
  hydrationAttempts: 12,
  hydratedPages: 12,
  fetchedBytes: 80000,
  providerFailures: 4
});

class ExternalSearchBudget {
  constructor({ limits = {}, mode = "observe" } = {}) {
    this.mode = mode === "observe" ? "observe" : "observe";
    this.limits = normalizeLimits({ ...DEFAULT_LIMITS, ...limits });
    this.usage = Object.fromEntries(Object.keys(this.limits).map((key) => [key, 0]));
  }

  observe(metric, amount = 1) {
    const key = String(metric || "").trim();
    if (!key) return this.snapshot();
    const increment = Number(amount);
    if (!Number.isFinite(increment) || increment <= 0) return this.snapshot();
    this.usage[key] = (this.usage[key] || 0) + increment;
    return this.snapshot();
  }

  snapshot() {
    const exceeded = Object.entries(this.usage)
      .filter(([key, value]) => Number.isFinite(this.limits[key]) && value > this.limits[key])
      .map(([metric, value]) => ({ metric, value, limit: this.limits[metric] }));
    return {
      mode: this.mode,
      usage: { ...this.usage },
      limits: { ...this.limits },
      exceeded,
      wouldBlock: exceeded.length > 0
    };
  }
}

function createExternalSearchBudget(options = {}) {
  return new ExternalSearchBudget(options);
}

function observeExternalSearchBudget(contextOrBudget, metric, amount = 1) {
  const budget = contextOrBudget?.externalSearchBudget || contextOrBudget;
  return budget?.observe?.(metric, amount);
}

function normalizeLimits(limits = {}) {
  return Object.fromEntries(Object.entries(limits).map(([key, value]) => {
    const parsed = Number(value);
    return [key, Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_LIMITS[key]];
  }));
}

module.exports = {
  DEFAULT_LIMITS,
  ExternalSearchBudget,
  createExternalSearchBudget,
  observeExternalSearchBudget
};
