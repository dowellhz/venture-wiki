"use strict";

const FEATURE_FLAGS = Object.freeze({
  POSTGRES_STORAGE: "postgres-storage",
  US_COMPANY_RADAR: "us-company-radar",
  FINANCING_RADAR_FEISHU_NOTIFY: "financing-radar-feishu-notify",
  BATCH_INGEST_V2: "batch-ingest-v2"
});

class FeatureFlags {
  constructor(flags = {}) {
    this._flags = new Map();
    this.setMany(flags);
  }

  isEnabled(flagName, context = {}) {
    const key = normalizeFlagName(flagName);
    if (!key || !this._flags.has(key)) return false;
    const value = this._flags.get(key);
    if (typeof value === "function") return Boolean(value(context));
    return Boolean(value);
  }

  set(flagName, value) {
    const key = normalizeFlagName(flagName);
    if (!key) return this;
    this._flags.set(key, value);
    return this;
  }

  setMany(flags = {}) {
    for (const [flagName, value] of Object.entries(flags || {})) this.set(flagName, value);
    return this;
  }

  enable(flagName) {
    return this.set(flagName, true);
  }

  disable(flagName) {
    return this.set(flagName, false);
  }

  whenEnabled(flagName, fn, context = {}) {
    if (!this.isEnabled(flagName, context)) return undefined;
    return typeof fn === "function" ? fn(context) : undefined;
  }

  snapshot(context = {}) {
    return Object.fromEntries(Array.from(this._flags.keys()).map((flagName) => [
      flagName,
      this.isEnabled(flagName, context)
    ]));
  }
}

function createFeatureFlags(flags = {}) {
  return new FeatureFlags(flags);
}

function normalizeFlagName(flagName) {
  return String(flagName || "").trim();
}

module.exports = {
  FEATURE_FLAGS,
  FeatureFlags,
  createFeatureFlags
};
